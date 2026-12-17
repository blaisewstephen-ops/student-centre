import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { Notification } from '../models/Notification';
import { registerAspirant, ElectionServiceError } from '../services/election.service';

const DEFAULT_PAGE_SIZE = 30;

export async function getMyNotifications(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;

    if (!userId) {
  return res.status(401).json({ message: 'Authentication required' });
    }
    
    const { before, limit } = req.query;

    const pageSize = Math.min(Number(limit) || DEFAULT_PAGE_SIZE, 100);

    const query: Record<string, unknown> = { recipient: userId };

    if (before && Types.ObjectId.isValid(before as string)) {
      const beforeNotif = await Notification.findById(before);
      if (beforeNotif) {
        query.createdAt = { $lt: beforeNotif.createdAt };
      }
    }

    const notifications = await Notification.find(query)
      .populate('sender', 'username displayName avatarUrl')
      .sort({ createdAt: -1 })
      .limit(pageSize);

    const unreadCount = await Notification.countDocuments({
      recipient: userId,
      isRead: false,
    });

    return res.status(200).json({ notifications, unreadCount });
  } catch (error) {
    console.error('[Notification] GetMyNotifications error:', error);
    return res.status(500).json({ message: 'Failed to fetch notifications' });
  }
}

export async function getAcademicCampaignNotification(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    const rawId = req.params.notificationId;
    const notificationId = Array.isArray(rawId) ? rawId[0] : rawId;

    if (!userId) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    if (
      typeof notificationId !== 'string' ||
      !Types.ObjectId.isValid(notificationId)
    ) {
      return res.status(400).json({ message: 'Invalid notification ID' });
    }

    const notification = await Notification.findOne({
      _id: notificationId,
      recipient: userId,
      type: 'academic_calendar',
      academicCampaignType: {
        $in: ['semester_completion', 'semester_commencement'],
      },
      academicYear: { $exists: true },
      semesterNumber: { $exists: true },
      yearOfStudy: { $exists: true, $ne: '' },
      academicPeriodKey: { $exists: true, $ne: '' },
    });

    if (!notification) {
      return res.status(404).json({ message: 'Campaign notification not found' });
    }

    return res.status(200).json({
      campaign: {
        type: notification.academicCampaignType,
        academicYear: notification.academicYear,
        semesterNumber: notification.semesterNumber,
        yearOfStudy: notification.yearOfStudy,
        ...(typeof notification.isFinalSemester === 'boolean'
          ? { isFinalSemester: notification.isFinalSemester }
          : {}),
        academicPeriodKey: notification.academicPeriodKey,
        content: notification.content,
        isRead: notification.isRead,
        createdAt: notification.createdAt,
      },
    });
  } catch (error) {
    console.error('[Notification] GetAcademicCampaignNotification error:', error);
    return res.status(500).json({ message: 'Failed to fetch campaign notification' });
  }
}

export async function markNotificationRead(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;

if (!userId) {
  return res.status(401).json({ message: 'Authentication required' });
}

const rawNotificationId = req.params.notificationId;
const notificationId = Array.isArray(rawNotificationId)
  ? rawNotificationId[0]
  : rawNotificationId;

if (
  typeof notificationId !== 'string' ||
  !Types.ObjectId.isValid(notificationId)
) {
      return res.status(400).json({ message: 'Invalid notification ID' });
    }

    const notification = await Notification.findOneAndUpdate(
      { _id: notificationId, recipient: userId },
      { isRead: true },
      { new: true }
    );

    if (!notification) {
      return res.status(404).json({ message: 'Notification not found' });
    }

    return res.status(200).json({ notification });
  } catch (error) {
    console.error('[Notification] MarkRead error:', error);
    return res.status(500).json({ message: 'Failed to mark notification as read' });
  }
}

export async function markAllNotificationsRead(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;

    if (!userId) {
  return res.status(401).json({ message: 'Authentication required' });
    }

    await Notification.updateMany(
      { recipient: userId, isRead: false },
      { isRead: true }
    );

    return res.status(200).json({ message: 'All notifications marked as read' });
  } catch (error) {
    console.error('[Notification] MarkAllRead error:', error);
    return res.status(500).json({ message: 'Failed to mark notifications as read' });
  }
}
export async function deleteNotification(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    const rawId = req.params.notificationId;
    const notificationId = Array.isArray(rawId) ? rawId[0] : rawId;

    if (!userId) return res.status(401).json({ message: 'Authentication required' });
    if (typeof notificationId !== 'string' || !Types.ObjectId.isValid(notificationId)) {
      return res.status(400).json({ message: 'Invalid notification ID' });
    }

    const notification = await Notification.findOneAndDelete({
      _id: notificationId, recipient: userId,
    });

    if (!notification) {
      return res.status(404).json({ message: 'Notification not found' });
    }

    return res.status(200).json({ message: 'Notification deleted' });
  } catch (error) {
    console.error('[Notification] Delete error:', error);
    return res.status(500).json({ message: 'Failed to delete notification' });
  }
}


/** Handles a student's response to an election registration invitation. */
export async function respondToElectionInvitation(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    const rawId = req.params.notificationId;
    const notificationId = Array.isArray(rawId) ? rawId[0] : rawId;
    const decision = req.body?.decision;

    if (!userId) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    if (
      typeof notificationId !== 'string' ||
      !Types.ObjectId.isValid(notificationId)
    ) {
      return res.status(400).json({ message: 'Invalid notification ID' });
    }

    if (decision !== 'register' && decision !== 'not_interested') {
      return res.status(400).json({
        message: 'Choose register or not interested.',
      });
    }

    const notification = await Notification.findOne({
      _id: notificationId,
      recipient: userId,
      type: 'election_registration',
    });

    if (!notification || !notification.electionId) {
      return res.status(404).json({
        message: 'Election invitation not found.',
      });
    }

    if (notification.actionTaken) {
      return res.status(200).json({
        message: 'You have already responded to this invitation.',
        actionTaken: true,
      });
    }

    if (decision === 'register') {
      try {
        await registerAspirant(notification.electionId.toString(), userId);
      } catch (error) {
        // If the student already registered through another screen,
        // treat this invitation as answered rather than trapping them.
        if (
          !(error instanceof ElectionServiceError) ||
          error.code !== 'ALREADY_REGISTERED'
        ) {
          throw error;
        }
      }
    }

    const updated = await Notification.findOneAndUpdate(
      {
        _id: notificationId,
        recipient: userId,
        type: 'election_registration',
      },
      {
        $set: {
          actionTaken: true,
          isRead: true,
        },
      },
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({ message: 'Election invitation not found.' });
    }

    return res.status(200).json({
      message: decision === 'register'
        ? 'You are registered as an aspirant.'
        : 'You have chosen not to participate.',
      actionTaken: true,
    });
  } catch (error) {
    if (error instanceof ElectionServiceError) {
      const status =
        error.code === 'NOT_ELIGIBLE' ||
        error.code === 'ACCOUNT_NOT_READY' ? 403 :
        error.code === 'ELECTION_NOT_FOUND' ? 404 :
        error.code === 'ALREADY_REGISTERED' ? 409 : 400;

      return res.status(status).json({
        message: error.message,
        code: error.code,
      });
    }

    console.error('[Notification] Election response failed:', error);
    return res.status(500).json({
      message: 'Could not submit your election invitation response.',
    });
  }
}
