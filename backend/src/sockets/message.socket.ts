import { Server } from 'socket.io';
import { Types } from 'mongoose';
import { Message } from '../models/Message';
import { Conversation } from '../models/Conversation';
import { createNotification } from '../utils/notify';
import { sendExpoPushToUser } from '../utils/push';
import { getOnlineSocketIds } from './presence.socket';
import { AuthenticatedSocket } from './socketAuth.middleware';

interface SendMessagePayload {
  conversationId: string;
  clientMessageId?: string;
  content?: string;
  attachmentUrl?: string;
  attachmentType?: 'image' | 'video' | 'file' | 'audio' | null;
  attachmentName?: string;
  attachmentMimeType?: string;
  attachmentExtension?: string;
  replyTo?: string | null;
}

interface DeleteMessagesPayload {
  conversationId: string;
  messageIds: string[];
  mode: 'me' | 'everyone';
}

type SocketAck = (response: { success?: true; error?: string }) => void;

export interface MessageSocketDependencies {
  isConversationParticipant: (
    conversationId: string,
    userId: string
  ) => Promise<boolean>;
  markMessagesRead: (conversationId: string, userId: string) => Promise<void>;
}

const defaultDependencies: MessageSocketDependencies = {
  async isConversationParticipant(conversationId, userId) {
    return Boolean(
      await Conversation.exists({
        _id: conversationId,
        participants: userId,
      })
    );
  },
  async markMessagesRead(conversationId, userId) {
    await Message.updateMany(
      {
        conversation: conversationId,
        sender: { $ne: userId },
        readBy: { $ne: userId },
      },
      { $addToSet: { readBy: userId } }
    );
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Active chat viewing is separate from general online presence.
// Track sockets so multiple devices/tabs for one user are handled safely.
const activeChatViewers = new Map<string, Map<string, Set<string>>>();

function removeActiveChatSocket(conversationId: string, userId: string, socketId: string) {
  const viewers = activeChatViewers.get(conversationId);
  const sockets = viewers?.get(userId);
  if (!viewers || !sockets) return;

  sockets.delete(socketId);
  if (sockets.size === 0) viewers.delete(userId);
  if (viewers.size === 0) activeChatViewers.delete(conversationId);
}

function broadcastActiveChatViewers(io: Server, conversationId: string) {
  const viewers = activeChatViewers.get(conversationId);
  io.to(`conversation:${conversationId}`).emit('chat:presence:update', {
    conversationId,
    activeUserIds: viewers ? Array.from(viewers.keys()) : [],
  });
}

export function registerMessageHandlers(
  io: Server,
  socket: AuthenticatedSocket,
  dependencies: MessageSocketDependencies = defaultDependencies
) {
  const userId = socket.userId!;

  socket.on('conversation:join', async (conversationId: unknown, ack?: SocketAck) => {
    if (
      typeof conversationId !== 'string' ||
      !Types.ObjectId.isValid(conversationId)
    ) {
      return ack?.({ error: 'Invalid conversation ID' });
    }

    try {
      const isParticipant = await dependencies.isConversationParticipant(
        conversationId,
        userId
      );
      if (!isParticipant) {
        return ack?.({ error: 'Conversation not found' });
      }

      await socket.join(`conversation:${conversationId}`);
      ack?.({ success: true });
    } catch (error) {
      console.error('[Socket] conversation:join error:', error);
      ack?.({ error: 'Failed to join conversation' });
    }
  });

  socket.on('conversation:leave', async (conversationId: unknown, ack?: SocketAck) => {
    if (
      typeof conversationId !== 'string' ||
      !Types.ObjectId.isValid(conversationId)
    ) {
      return ack?.({ error: 'Invalid conversation ID' });
    }

    try {
      // Clear this socket's active-viewing state before leaving the room.
      removeActiveChatSocket(conversationId, userId, socket.id);
      broadcastActiveChatViewers(io, conversationId);

      // Leaving is safe even if membership has since been revoked; always clear a stale room.
      await socket.leave(`conversation:${conversationId}`);
      const isParticipant = await dependencies.isConversationParticipant(
        conversationId,
        userId
      );
      if (!isParticipant) {
        return ack?.({ error: 'Conversation not found' });
      }
      ack?.({ success: true });
    } catch (error) {
      console.error('[Socket] conversation:leave error:', error);
      ack?.({ error: 'Failed to leave conversation' });
    }
  });

  socket.on('message:send', async (payload: SendMessagePayload, ack) => {
    try {
      const { conversationId, clientMessageId, content, attachmentUrl, attachmentType, attachmentName, attachmentMimeType, attachmentExtension, replyTo } = payload;

      if (!conversationId || !Types.ObjectId.isValid(conversationId)) {
        return ack?.({ error: 'Invalid conversation ID' });
      }
      if ((!content || content.trim().length === 0) && !attachmentUrl) {
        return ack?.({ error: 'Message must have content or an attachment' });
      }

      const conversation = await Conversation.findOne({
        _id: conversationId,
        participants: userId,
      });

      if (!conversation) {
        return ack?.({ error: 'Conversation not found' });
      }

      if (clientMessageId !== undefined) {
        if (
          typeof clientMessageId !== 'string' ||
          clientMessageId.length < 8 ||
          clientMessageId.length > 128
        ) {
          return ack?.({ error: 'Invalid client message ID' });
        }

        const existingMessage = await Message.findOne({
          sender: userId,
          conversation: conversationId,
          clientMessageId,
        }).populate([
          { path: 'sender', select: 'username displayName avatarUrl' },
          {
            path: 'replyTo',
            select: 'content sender',
            populate: { path: 'sender', select: 'username displayName' },
          },
        ]);

        if (existingMessage) {
          return ack?.({ success: true, message: existingMessage });
        }
      }

      if (attachmentUrl) {
        return ack?.({
          error: 'Attachments must be uploaded and sent through the authenticated HTTP endpoint',
        });
      }

      const focusDownloadAssignments = attachmentUrl && !conversation.isGroup && conversation.focusState?.unit
        ? [{
            recipient: conversation.participants.find(
              participant => participant.toString() !== userId
            )!,
            courseUnit: conversation.focusState.unitName || conversation.focusState.unit,
            assignedAt: new Date(),
          }]
        : [];

      const message = await Message.create({
        conversation: conversationId,
        sender: userId,
        ...(clientMessageId ? { clientMessageId } : {}),
        content: content?.trim() || '',
        attachmentUrl: attachmentUrl || undefined,
        attachmentType: attachmentType || null,
        attachmentName: attachmentName || undefined,
        attachmentMimeType: attachmentMimeType || undefined,
        attachmentExtension: attachmentExtension || undefined,
        focusDownloadAssignments,
        replyTo: replyTo && Types.ObjectId.isValid(replyTo) ? replyTo : null,
        readBy: [userId],
        deliveredTo: [userId],
      });

      conversation.lastMessage = message._id;
      conversation.lastMessageAt = new Date();
      await conversation.save();

      const populatedMessage = await message.populate([
        { path: 'sender', select: 'username displayName avatarUrl' },
        {
          path: 'replyTo',
          select: 'content sender',
          populate: { path: 'sender', select: 'username displayName' },
        },
      ]);

      io.to(`conversation:${conversationId}`).emit('message:new', {
        message: populatedMessage,
      });

      // Sync cached histories on every authenticated participant's devices.
      for (const participantId of conversation.participants) {
        io.to(`user:${participantId.toString()}`).emit('message:sync', {
          type: 'upsert',
          conversationId,
          message: populatedMessage,
        });
      }

      const otherParticipants = conversation.participants.filter(
        (p) => p.toString() !== userId
      );

      for (const participantId of otherParticipants) {
        const socketIds = getOnlineSocketIds(participantId.toString());
        if (socketIds.length === 0) {
          await createNotification({
            recipientId: participantId.toString(),
            senderId: userId,
            type: 'message',
            content: content?.trim().slice(0, 100) || 'Sent an attachment',
            relatedConversationId: conversationId,
          });
        } else {
          void sendExpoPushToUser(
            participantId.toString(),
            userId,
            content?.trim() || 'Sent an attachment',
            conversationId
          );
        }
      }

      ack?.({ success: true, message: populatedMessage });
    } catch (error) {
      console.error('[Socket] message:send error:', error);
      ack?.({ error: 'Failed to send message' });
    }
  });

  socket.on('message:delete', async (payload: DeleteMessagesPayload, ack) => {
    try {
      if (!isRecord(payload) || typeof payload.conversationId !== 'string') {
        return ack?.({ error: 'Invalid conversation ID' });
      }

      const { conversationId, messageIds, mode } = payload;

      if (!conversationId || !Types.ObjectId.isValid(conversationId)) {
        return ack?.({ error: 'Invalid conversation ID' });
      }

      const isParticipant = await dependencies.isConversationParticipant(
        conversationId,
        userId
      );
      if (!isParticipant) {
        return ack?.({ error: 'Conversation not found' });
      }

      if (!Array.isArray(messageIds) || messageIds.length === 0) {
        return ack?.({ error: 'messageIds must be a non-empty array' });
      }
      if (messageIds.some((id) => !Types.ObjectId.isValid(id))) {
        return ack?.({ error: 'One or more message IDs are invalid' });
      }
      if (mode !== 'me' && mode !== 'everyone') {
        return ack?.({ error: "mode must be 'me' or 'everyone'" });
      }

      const messages = await Message.find({
        _id: { $in: messageIds },
        conversation: conversationId,
      });

      if (messages.length !== messageIds.length) {
        return ack?.({ error: 'One or more messages not found' });
      }

      if (mode === 'everyone') {
        const notSender = messages.some((m) => m.sender.toString() !== userId);
        if (notSender) {
          return ack?.({ error: 'Can only delete-for-everyone your own messages' });
        }
        const conversation = await Conversation.findOne({
          _id: conversationId,
          participants: userId,
        }).select('participants');

        if (!conversation) {
          return ack?.({ error: 'Conversation not found' });
        }

        await Message.updateMany(
          { _id: { $in: messageIds } },
          { $set: { isDeleted: true, content: '', attachmentUrl: undefined } }
        );

        // Update active conversation viewers.
        io.to(`conversation:${conversationId}`).emit('message:deleted', {
          conversationId,
          messageIds,
          mode,
        });

        // Update existing offline histories on every participant's devices.
        for (const participantId of conversation.participants) {
          for (const messageId of messageIds) {
            io.to(`user:${participantId.toString()}`).emit('message:sync', {
              type: 'deleted',
              conversationId,
              messageId,
            });
          }
        }
      } else {
        await Message.updateMany(
          { _id: { $in: messageIds } },
          { $addToSet: { deletedFor: userId } }
        );
        // "Delete for me" is local to the deleter — no broadcast
      }

      ack?.({ success: true, messageIds, mode });
    } catch (error) {
      console.error('[Socket] message:delete error:', error);
      ack?.({ error: 'Failed to delete messages' });
    }
  });

  async function handleTyping(
    event: 'typing:start' | 'typing:stop',
    payload: unknown,
    ack?: SocketAck
  ) {
    if (
      !isRecord(payload) ||
      typeof payload.conversationId !== 'string' ||
      !Types.ObjectId.isValid(payload.conversationId)
    ) {
      return ack?.({ error: 'Invalid conversation ID' });
    }

    try {
      const conversationId = payload.conversationId;
      const isParticipant = await dependencies.isConversationParticipant(
        conversationId,
        userId
      );
      if (!isParticipant) {
        return ack?.({ error: 'Conversation not found' });
      }

      // Reach the open chat and every participant's personal room, so the
      // Messages list can show "Typing..." too. One emit means no duplicates.
      let broadcast = socket.to(`conversation:${conversationId}`);
      try {
        const found = await Conversation.findById(conversationId)
          .select('participants')
          .lean();
        for (const participantId of found?.participants || []) {
          const id = String(participantId);
          if (id !== String(userId)) broadcast = broadcast.to(`user:${id}`);
        }
      } catch (lookupError) {
        console.warn('[Socket] Typing participant lookup failed:', lookupError);
      }
      broadcast.emit('typing:update', {
        userId,
        conversationId,
        isTyping: event === 'typing:start',
      });
      ack?.({ success: true });
    } catch (error) {
      console.error(`[Socket] ${event} error:`, error);
      ack?.({ error: 'Failed to update typing status' });
    }
  }

  socket.on('chat:active', async (payload: unknown, ack?: SocketAck) => {
    if (
      !isRecord(payload) ||
      typeof payload.conversationId !== 'string' ||
      !Types.ObjectId.isValid(payload.conversationId) ||
      typeof payload.active !== 'boolean'
    ) {
      return ack?.({ error: 'Invalid active-chat payload' });
    }

    const conversationId = payload.conversationId;
    try {
      const isParticipant = await dependencies.isConversationParticipant(
        conversationId,
        userId
      );
      if (!isParticipant) {
        return ack?.({ error: 'Conversation not found' });
      }

      // Only a socket currently in the conversation room may announce active viewing.
      if (!socket.rooms.has(`conversation:${conversationId}`)) {
        return ack?.({ error: 'Join the conversation before updating active status' });
      }

      if (payload.active) {
        let viewers = activeChatViewers.get(conversationId);
        if (!viewers) {
          viewers = new Map<string, Set<string>>();
          activeChatViewers.set(conversationId, viewers);
        }

        let sockets = viewers.get(userId);
        if (!sockets) {
          sockets = new Set<string>();
          viewers.set(userId, sockets);
        }
        sockets.add(socket.id);
      } else {
        removeActiveChatSocket(conversationId, userId, socket.id);
      }

      broadcastActiveChatViewers(io, conversationId);
      ack?.({ success: true });
    } catch (error) {
      console.error('[Socket] chat:active error:', error);
      ack?.({ error: 'Failed to update active-chat status' });
    }
  });

  socket.on('typing:start', (payload: unknown, ack?: SocketAck) => {
    return handleTyping('typing:start', payload, ack);
  });

  socket.on('typing:stop', (payload: unknown, ack?: SocketAck) => {
    return handleTyping('typing:stop', payload, ack);
  });

  socket.on('message:delivered', async (payload: unknown, ack?: SocketAck) => {
    if (
      !isRecord(payload) ||
      typeof payload.conversationId !== 'string' ||
      !Types.ObjectId.isValid(payload.conversationId) ||
      typeof payload.messageId !== 'string' ||
      !Types.ObjectId.isValid(payload.messageId)
    ) {
      return ack?.({ error: 'Invalid delivery receipt' });
    }

    const { conversationId, messageId } = payload;

    try {
      const isParticipant = await dependencies.isConversationParticipant(
        conversationId,
        userId
      );
      if (!isParticipant) {
        return ack?.({ error: 'Conversation not found' });
      }

      const message = await Message.findOneAndUpdate(
        {
          _id: messageId,
          conversation: conversationId,
          sender: { $ne: userId },
        },
        { $addToSet: { deliveredTo: userId } },
        { new: true }
      ).select('_id sender');

      if (!message) {
        return ack?.({ error: 'Message not found' });
      }

      const update = {
        conversationId,
        messageId: String(message._id),
        recipientId: userId,
      };

      io.to(`conversation:${conversationId}`).emit('message:delivered:update', update);
      io.to(`user:${String(message.sender)}`).emit('message:delivered:update', update);
      ack?.({ success: true });
    } catch (error) {
      console.error('[Socket] message:delivered error:', error);
      ack?.({ error: 'Failed to acknowledge delivery' });
    }
  });

  socket.on('message:read', async (payload: unknown, ack?: SocketAck) => {
    if (
      !isRecord(payload) ||
      typeof payload.conversationId !== 'string' ||
      !Types.ObjectId.isValid(payload.conversationId)
    ) {
      return ack?.({ error: 'Invalid conversation ID' });
    }

    const conversationId = payload.conversationId;

    try {
      const isParticipant = await dependencies.isConversationParticipant(
        conversationId,
        userId
      );
      if (!isParticipant) {
        return ack?.({ error: 'Conversation not found' });
      }

      await dependencies.markMessagesRead(conversationId, userId);
      io.to(`conversation:${conversationId}`).emit('message:read:update', {
        conversationId,
        readerId: userId,
      });
      ack?.({ success: true });
    } catch (error) {
      console.error('[Socket] message:read error:', error);
      ack?.({ error: 'Failed to mark messages as read' });
    }
  });

  socket.on('disconnecting', () => {
    for (const room of socket.rooms) {
      if (!room.startsWith('conversation:')) continue;
      const conversationId = room.slice('conversation:'.length);
      removeActiveChatSocket(conversationId, userId, socket.id);
      broadcastActiveChatViewers(io, conversationId);
    }
  });
}
