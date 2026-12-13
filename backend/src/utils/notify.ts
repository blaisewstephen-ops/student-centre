import { Notification, NotificationType } from '../models/Notification';
import { User } from '../models/User';
import {
  sendExpoDiscussionPushToUser,
  sendExpoEventPushToUser,
  sendExpoPushToUser,
} from './push';

interface CreateNotificationParams {
  recipientId: string;
  senderId?: string;
  type: NotificationType;
  content: string;
  relatedConversationId?: string;
  eventId?: string;
  eventTitle?: string;
  eventThumbnailUrl?: string;
  eventAction?: 'invitation' | 'updated' | 'reminder';
  eventStartAt?: Date;
  eventEndAt?: Date;
  postId?: string;
  discussionId?: string;
  discussionKind?: 'comment' | 'challenge';
  parentDiscussionId?: string;
}

export async function createNotification(params: CreateNotificationParams) {
  try {
    if ((params.type === 'message' || params.type === 'discussion') && params.senderId) {
      const recipient = await User.findById(params.recipientId).select('mutedUsers');
      const isMuted = recipient?.mutedUsers?.some(
        (id) => id.toString() === params.senderId
      );
      if (isMuted) return null;
    }

    const notification = await Notification.create({
      recipient: params.recipientId,
      sender: params.senderId,
      type: params.type,
      content: params.content,
      relatedConversation: params.relatedConversationId,
      eventId: params.eventId,
      eventTitle: params.eventTitle,
      eventThumbnailUrl: params.eventThumbnailUrl,
      eventAction: params.eventAction,
      eventStartAt: params.eventStartAt,
      eventEndAt: params.eventEndAt,
      postId: params.postId,
      discussionId: params.discussionId,
      discussionKind: params.discussionKind,
      parentDiscussionId: params.parentDiscussionId,
    });

    if (params.type === 'message' && params.senderId) {
      void sendExpoPushToUser(
        params.recipientId,
        params.senderId,
        params.content,
        params.relatedConversationId
      );
    }

    if (
      params.type === 'discussion' &&
      params.senderId &&
      params.postId &&
      params.discussionId &&
      params.discussionKind
    ) {
      void sendExpoDiscussionPushToUser(
        params.recipientId,
        params.senderId,
        params.content,
        params.postId,
        params.discussionId,
        params.discussionKind,
        params.parentDiscussionId
      );
    }

    if (
      params.type === 'event' &&
      params.eventId &&
      params.eventTitle &&
      params.eventAction
    ) {
      void sendExpoEventPushToUser(
        params.recipientId,
        params.eventId,
        params.eventTitle,
        params.eventAction,
        params.content
      );
    }

    return notification;
  } catch (error) {
    console.error('[Notify] Failed to create notification:', error);
    return null;
  }
}