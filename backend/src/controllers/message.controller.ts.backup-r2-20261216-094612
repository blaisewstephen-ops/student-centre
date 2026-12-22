//The message.controller.ts file

import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { Message } from '../models/Message';
import { Conversation } from '../models/Conversation';
import { AcademicProfile } from '../models/AcademicProfile';
import { createNotification } from '../utils/notify';
import type { Server } from 'socket.io';

const DEFAULT_PAGE_SIZE = 30;

export async function sendMessage(req: Request, res: Response) {
  try {
    const senderId = req.user?.userId;

if (!senderId) {
  return res.status(401).json({ message: 'Authentication required' });
}

const { conversationId, content, attachmentUrl, attachmentType, attachmentName, attachmentMimeType, attachmentExtension } = req.body;
    const rawClientMessageId = req.body?.clientMessageId;

    if (
      rawClientMessageId !== undefined &&
      (typeof rawClientMessageId !== 'string' ||
        rawClientMessageId.trim().length === 0 ||
        rawClientMessageId.trim().length > 128)
    ) {
      return res.status(400).json({ message: 'Invalid clientMessageId' });
    }

    const clientMessageId =
      typeof rawClientMessageId === 'string'
        ? rawClientMessageId.trim()
        : undefined;

    if (!conversationId || !Types.ObjectId.isValid(conversationId)) {
      return res.status(400).json({ message: 'Valid conversationId is required' });
    }

    if ((!content || content.trim().length === 0) && !attachmentUrl) {
      return res.status(400).json({ message: 'Message must have content or an attachment' });
    }

    if (content && content.length > 5000) {
      return res.status(400).json({ message: 'Message too long (max 5000 characters)' });
    }

    // Confirm sender is actually a participant of this conversation
    const conversation = await Conversation.findOne({
      _id: conversationId,
      participants: senderId,
    });

    if (!conversation) {
      return res.status(404).json({ message: 'Conversation not found' });
    }

    // Return an existing message when an offline retry reuses its client ID.
    if (clientMessageId) {
      const existingMessage = await Message.findOne({
        sender: senderId,
        conversation: conversationId,
        clientMessageId,
      });

      if (existingMessage) {
        const populatedExisting = await existingMessage.populate(
          'sender',
          'username displayName avatarUrl'
        );
        return res.status(200).json({ message: populatedExisting });
      }
    }

    let focusDownloadAssignments: Array<{ recipient: Types.ObjectId; courseUnit: string; assignedAt: Date }> = [];
    if (attachmentUrl && !conversation.isGroup && conversation.focusState?.unit) {
      const recipientId = conversation.participants.find(
        participant => participant.toString() !== senderId
      );
      if (recipientId) {
        focusDownloadAssignments = [{
          recipient: recipientId,
          courseUnit: conversation.focusState.unitName || conversation.focusState.unit,
          assignedAt: new Date(),
        }];
      }
    }

    let message;

    try {
      message = await Message.create({
        conversation: conversationId,
        sender: senderId,
        clientMessageId: clientMessageId || undefined,
        content: content?.trim() || '',
        attachmentUrl: attachmentUrl || undefined,
        attachmentType: attachmentType || null,
        attachmentName: attachmentName || undefined,
        attachmentMimeType: attachmentMimeType || undefined,
        attachmentExtension: attachmentExtension || undefined,
        focusDownloadAssignments,
        readBy: [senderId],
        deliveredTo: [senderId],
      });
    } catch (createError) {
      // A concurrent retry may win the unique-index race.
      if (clientMessageId && (createError as { code?: number })?.code === 11000) {
        const existingMessage = await Message.findOne({
          sender: senderId,
          conversation: conversationId,
          clientMessageId,
        });

        if (existingMessage) {
          const populatedExisting = await existingMessage.populate(
            'sender',
            'username displayName avatarUrl'
          );
          return res.status(200).json({ message: populatedExisting });
        }
      }

      throw createError;
    }

    conversation.lastMessage = message._id;
    conversation.lastMessageAt = new Date();
    await conversation.save();

    const populatedMessage = await message.populate('sender', 'username displayName avatarUrl');

    const preview = content?.trim()
      ? content.trim().slice(0, 180)
      : 'Sent you an attachment';

    await Promise.all(
      conversation.participants
        .filter((participant) => participant.toString() !== senderId)
        .map((participant) =>
          createNotification({
            recipientId: participant.toString(),
            senderId,
            type: 'message',
            content: preview,
            relatedConversationId: conversationId,
          })
        )
    );

    return res.status(201).json({ message: populatedMessage });
  } catch (error) {
    console.error('[Message] Send error:', error);
    return res.status(500).json({ message: 'Failed to send message' });
  }
}

export async function getMessages(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;

if (!userId) {
  return res.status(401).json({ message: 'Authentication required' });
}

const rawConversationId = req.params.conversationId;
const conversationId = Array.isArray(rawConversationId)
  ? rawConversationId[0]
  : rawConversationId;

const { before, limit } = req.query;

if (
  typeof conversationId !== 'string' ||
  !Types.ObjectId.isValid(conversationId)
) {
      return res.status(400).json({ message: 'Invalid conversation ID' });
    }

    // Confirm requester is a participant
    const conversation = await Conversation.findOne({
      _id: conversationId,
      participants: userId,
    });

    if (!conversation) {
      return res.status(404).json({ message: 'Conversation not found' });
    }

    const pageSize = Math.min(Number(limit) || DEFAULT_PAGE_SIZE, 100);

    const query: Record<string, unknown> = {
      conversation: conversationId,
      isDeleted: false,
      deletedFor: { $ne: new Types.ObjectId(userId) },
    };

    // Stable cursor: include _id so messages sharing a timestamp are not skipped.
    if (typeof before === 'string' && Types.ObjectId.isValid(before)) {
      const beforeMessage = await Message.findOne({
        _id: new Types.ObjectId(before),
        conversation: conversationId,
      }).select('_id createdAt');

      if (beforeMessage) {
        query.$or = [
          { createdAt: { $lt: beforeMessage.createdAt } },
          {
            createdAt: beforeMessage.createdAt,
            _id: { $lt: beforeMessage._id },
          },
        ];
      }
    }

    const messages = await Message.find(query)
      .populate('sender', 'username displayName avatarUrl')
      .sort({ createdAt: -1, _id: -1 })
      .limit(pageSize);

    // Reverse so the client receives oldest-first for natural rendering
    return res.status(200).json({ messages: messages.reverse() });
  } catch (error) {
    console.error('[Message] GetMessages error:', error);
    return res.status(500).json({ message: 'Failed to fetch messages' });
  }
}

export async function markAsRead(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;

if (!userId) {
  return res.status(401).json({ message: 'Authentication required' });
}

const rawConversationId = req.params.conversationId;
const conversationId = Array.isArray(rawConversationId)
  ? rawConversationId[0]
  : rawConversationId;

if (
  typeof conversationId !== 'string' ||
  !Types.ObjectId.isValid(conversationId)
) {
      return res.status(400).json({ message: 'Invalid conversation ID' });
    }

    const conversation = await Conversation.findOne({
      _id: conversationId,
      participants: userId,
    });

    if (!conversation) {
      return res.status(404).json({ message: 'Conversation not found' });
    }

    await Message.updateMany(
      {
        conversation: conversationId,
        readBy: { $ne: userId },
      },
      {
        $addToSet: { readBy: userId },
      }
    );

    const io = req.app.get('io') as Server | undefined;
    io?.to(`conversation:${conversationId}`).emit('message:read:update', {
      conversationId,
      readerId: userId,
    });

    return res.status(200).json({ message: 'Messages marked as read' });
  } catch (error) {
    console.error('[Message] MarkAsRead error:', error);
    return res.status(500).json({ message: 'Failed to mark messages as read' });
  }
}

export async function editMessage(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const rawMessageId = req.params.messageId;
    const messageId = Array.isArray(rawMessageId)
      ? rawMessageId[0]
      : rawMessageId;

    if (
      typeof messageId !== 'string' ||
      !Types.ObjectId.isValid(messageId)
    ) {
      return res.status(400).json({ message: 'Invalid message ID' });
    }

    if (typeof req.body?.content !== 'string') {
      return res.status(400).json({ message: 'Message text is required' });
    }

    const content = req.body.content.trim();

    if (!content) {
      return res.status(400).json({ message: 'Message cannot be empty' });
    }

    if (content.length > 5000) {
      return res.status(400).json({
        message: 'Message too long (max 5000 characters)',
      });
    }

    const existingMessage = await Message.findById(messageId);

    if (!existingMessage) {
      return res.status(404).json({ message: 'Message not found' });
    }

    if (existingMessage.sender.toString() !== userId) {
      return res.status(403).json({
        message: 'You can only edit your own messages',
      });
    }

    const conversation = await Conversation.findOne({
      _id: existingMessage.conversation,
      participants: userId,
    });

    if (!conversation) {
      return res.status(404).json({ message: 'Conversation not found' });
    }

    if (
      existingMessage.isDeleted ||
      existingMessage.attachmentUrl ||
      existingMessage.attachmentType ||
      existingMessage.attachmentName ||
      !existingMessage.content
    ) {
      return res.status(409).json({
        message: 'Only active text-only messages can be edited',
      });
    }

    const senderObjectId = new Types.ObjectId(userId);

    // Atomic guard: readBy must contain no participant other than the sender.
    const updatedMessage = await Message.findOneAndUpdate(
      {
        _id: messageId,
        conversation: existingMessage.conversation,
        sender: senderObjectId,
        isDeleted: false,
        attachmentUrl: { $in: [null, ''] },
        attachmentType: { $in: [null, ''] },
        attachmentName: { $in: [null, ''] },
        readBy: {
          $not: {
            $elemMatch: { $ne: senderObjectId },
          },
        },
      } as any,
      {
        $set: {
          content,
          isEdited: true,
        },
      },
      {
        new: true,
        runValidators: true,
      }
    ).populate('sender', 'username displayName avatarUrl');

    if (!updatedMessage) {
      return res.status(409).json({
        message: 'This message can no longer be edited because it has been read or changed',
      });
    }

    const io = req.app.get('io') as Server | undefined;
    const conversationId = existingMessage.conversation.toString();

    io?.to(`conversation:${conversationId}`).emit('message:updated', {
      conversationId,
      message: updatedMessage,
    });

    // Keep offline histories synchronized on all participant devices.
    for (const participantId of conversation.participants) {
      io?.to(`user:${participantId.toString()}`).emit('message:sync', {
        type: 'upsert',
        conversationId,
        message: updatedMessage,
      });
    }

    return res.status(200).json({ message: updatedMessage });
  } catch (error) {
    console.error('[Message] Edit error:', error);
    return res.status(500).json({ message: 'Failed to edit message' });
  }
}

export async function deleteMessage(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;

if (!userId) {
  return res.status(401).json({ message: 'Authentication required' });
}

const rawMessageId = req.params.messageId;
const messageId = Array.isArray(rawMessageId)
  ? rawMessageId[0]
  : rawMessageId;

if (
  typeof messageId !== 'string' ||
  !Types.ObjectId.isValid(messageId)
) {
      return res.status(400).json({ message: 'Invalid message ID' });
    }

    const message = await Message.findById(messageId);

    if (!message) {
      return res.status(404).json({ message: 'Message not found' });
    }

    if (message.sender.toString() !== userId) {
      return res.status(403).json({ message: 'You can only delete your own messages' });
    }

    const conversation = await Conversation.findOne({
      _id: message.conversation,
      participants: userId,
    });

    if (!conversation) {
      return res.status(404).json({ message: 'Conversation not found' });
    }

    message.isDeleted = true;
    message.content = '';
    message.attachmentUrl = undefined;
    await message.save();

    const conversationId = message.conversation.toString();
    const io = req.app.get('io') as Server | undefined;

    io?.to(`conversation:${conversationId}`).emit('message:deleted', {
      conversationId,
      messageIds: [messageId],
      mode: 'everyone',
    });

    // Notify all authenticated participant devices, including the sender's.
    for (const participantId of conversation.participants) {
      io?.to(`user:${participantId.toString()}`).emit('message:sync', {
        type: 'deleted',
        conversationId,
        messageId,
      });
    }

    return res.status(200).json({ message: 'Message deleted' });
  } catch (error) {
    console.error('[Message] Delete error:', error);
    return res.status(500).json({ message: 'Failed to delete message' });
  }
}
export const uploadAttachment = async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No file uploaded.' });
    }

    // Construct the relative path to access the file via static middleware
    const relativePath = `/uploads/${req.file.filename}`;
    const isImage = req.file.mimetype.startsWith('image/');

    // Return all keys (url, mediaUrl, filePath) to ensure frontend compatibility
    return res.status(200).json({
      url: relativePath,
      mediaUrl: relativePath,
      filePath: relativePath,
      type: isImage ? 'image' : 'file',
      filename: req.file.filename,
    });
  } catch (error: any) {
    console.error('[Upload Controller Error]:', error);
    return res.status(500).json({ message: 'Failed to process uploaded file.' });
  }
};



