import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { Conversation } from '../models/Conversation';
import { AcademicProfile } from '../models/AcademicProfile';
import { Message } from '../models/Message';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getR2 } from '../config/r2';
import { downloadLegacyFocusAttachment } from '../services/legacy-focus-download';

function normalizeUnit(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLocaleLowerCase() : '';
}

function profileUnits(profile: any): string[] {
  return [
    ...(profile.mainUnits || []),
    ...(profile.commonUnits || []),
    ...(profile.otherUnits || []),
  ].map(normalizeUnit).filter(Boolean);
}

function unitDisplay(profile: any, unit: string) {
  const detail = (profile.unitDetails || []).find(
    (item: any) => normalizeUnit(item.unit) === unit
  );

  return {
    unit,
    unitName: detail?.fullName || detail?.unit || unit,
    unitCode: detail?.code || undefined,
  };
}

async function getOneToOneConversation(conversationId: unknown, userId: string) {
  if (typeof conversationId !== 'string' || !Types.ObjectId.isValid(conversationId)) {
    return null;
  }

  const conversation = await Conversation.findOne({
    _id: conversationId,
    participants: userId,
    isGroup: false,
  });

  if (!conversation || conversation.participants.length !== 2) return null;
  return conversation;
}

export async function getFocusState(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ message: 'Authentication required' });

    const conversation = await getOneToOneConversation(req.params.conversationId, userId);
    if (!conversation) return res.status(404).json({ message: 'One-to-one conversation not found' });

    const profiles = await AcademicProfile.find({
      user: { $in: conversation.participants },
    }).lean();

    const shared = profiles.length === 2
      ? profileUnits(profiles[0]).filter(unit => profileUnits(profiles[1]).includes(unit))
      : [];

    const profileForDisplay = profiles.find(
      profile => String(profile.user) !== userId
    ) || profiles[0];

    const sharedUnits = [...new Set(shared)].map(unit =>
      unitDisplay(profileForDisplay, unit)
    );

    return res.json({
      focusState: conversation.focusState || null,
      focusEvents: conversation.focusEvents || [],
      sharedUnits,
    });
  } catch (error) {
    console.error('[Focus] State error:', error);
    return res.status(500).json({ message: 'Could not load chat focus.' });
  }
}

export async function startFocus(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ message: 'Authentication required' });

    const { conversationId, unit } = req.body || {};
    const conversation = await getOneToOneConversation(conversationId, userId);
    if (!conversation) return res.status(404).json({ message: 'One-to-one conversation not found' });

    if (typeof unit !== 'string' || !unit.trim()) {
      return res.status(400).json({ message: 'A course unit is required.' });
    }

    const profiles = await AcademicProfile.find({
      user: { $in: conversation.participants },
    }).lean();

    if (profiles.length !== 2) {
      return res.status(400).json({ message: 'Both students must have academic profiles to use Focus.' });
    }

    const normalized = normalizeUnit(unit);
    const firstUnits = profileUnits(profiles[0]);
    const secondUnits = profileUnits(profiles[1]);

    if (!firstUnits.includes(normalized) || !secondUnits.includes(normalized)) {
      return res.status(403).json({ message: 'That unit is not shared by both students.' });
    }

    const otherProfile = profiles.find(profile => String(profile.user) !== userId) || profiles[0];
    const display = unitDisplay(otherProfile, normalized);
    const now = new Date();

    conversation.focusState = {
      unit: normalized,
      unitName: display.unitName,
      unitCode: display.unitCode,
      startedAt: now,
      startedBy: new Types.ObjectId(userId),
    };

    conversation.focusEvents = conversation.focusEvents || [];
    conversation.focusEvents.push({
      ...display,
      action: 'start',
      createdAt: now,
      createdBy: new Types.ObjectId(userId),
    });

    await conversation.save();

    return res.json({
      focusState: conversation.focusState,
      focusEvent: conversation.focusEvents[conversation.focusEvents.length - 1],
    });
  } catch (error) {
    console.error('[Focus] Start error:', error);
    return res.status(500).json({ message: 'Could not start Focus.' });
  }
}

export async function stopFocus(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ message: 'Authentication required' });

    const conversation = await getOneToOneConversation(req.params.conversationId, userId);
    if (!conversation) return res.status(404).json({ message: 'One-to-one conversation not found' });

    const current = conversation.focusState;
    if (current?.unit) {
      const now = new Date();
      conversation.focusEvents = conversation.focusEvents || [];
      conversation.focusEvents.push({
        unit: current.unit,
        unitName: current.unitName,
        unitCode: current.unitCode,
        action: 'stop',
        createdAt: now,
        createdBy: new Types.ObjectId(userId),
      });
      conversation.focusState = null;
      await conversation.save();
    }

    return res.json({
      focusState: null,
      focusEvents: conversation.focusEvents || [],
    });
  } catch (error) {
    console.error('[Focus] Stop error:', error);
    return res.status(500).json({ message: 'Could not stop Focus.' });
  }
}

export async function getFocusDownloads(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ message: 'Authentication required' });

    const messages = await Message.find({
      'focusDownloadAssignments.recipient': userId,
      attachmentUrl: { $exists: true, $ne: '' },
      isDeleted: false,
    })
      .select('conversation sender content attachmentUrl attachmentType attachmentName attachmentMimeType attachmentExtension focusDownloadAssignments createdAt')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    const assignments = messages.flatMap(message =>
      (message.focusDownloadAssignments || [])
        .filter((assignment: any) =>
          String(assignment.recipient) === userId &&
          assignment.assignedAt &&
          new Date(assignment.assignedAt).getTime() <=
            new Date(message.createdAt).getTime()
        )
        .map((assignment: any) => ({
          messageId: String(message._id),
          conversationId: String(message.conversation),
          senderId: String(message.sender),
          attachmentUrl: message.attachmentUrl,
          attachmentType: message.attachmentType,
          attachmentName: message.attachmentName,
          attachmentMimeType: message.attachmentMimeType,
          attachmentExtension: message.attachmentExtension,
          courseUnit: assignment.courseUnit,
          assignedAt: assignment.assignedAt,
        }))
    );

    return res.json({ assignments });
  } catch (error) {
    console.error('[Focus] Downloads error:', error);
    return res.status(500).json({ message: 'Could not load Focus downloads.' });
  }
}


export async function downloadFocusAttachment(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const messageIdParam = req.params.messageId;
    const messageId =
      typeof messageIdParam === 'string' ? messageIdParam : '';
    if (!Types.ObjectId.isValid(messageId)) {
      return res.status(400).json({ message: 'Invalid message ID.' });
    }

    const message = await Message.findOne({
      _id: messageId,
      'focusDownloadAssignments.recipient': userId,
      attachmentUrl: { $exists: true, $ne: '' },
      isDeleted: false,
    }).select(
      'conversation sender attachmentUrl attachmentName attachmentMimeType focusDownloadAssignments'
    );

    if (!message) {
      return res.status(404).json({ message: 'Assigned attachment not found.' });
    }

    const conversation = await Conversation.findOne({
      _id: message.conversation,
      participants: userId,
      isGroup: false,
    }).select('_id');

    if (!conversation) {
      return res.status(403).json({ message: 'You cannot access this attachment.' });
    }

    const assigned = (message.focusDownloadAssignments || []).some(
      (item: any) => String(item.recipient) === userId
    );

    if (!assigned) {
      return res.status(403).json({ message: 'This attachment is not assigned to you.' });
    }

    const storedUrl = String(message.attachmentUrl || '');

    if (storedUrl.startsWith('message-attachments/')) {
      const senderId = String(message.sender);
      if (
        !new RegExp(`^message-attachments/${senderId}/[a-f0-9-]{36}$`, 'i').test(storedUrl)
      ) {
        return res.status(400).json({ message: 'Invalid attachment location.' });
      }

      const { client, bucket } = getR2();
      const object = await client.send(new GetObjectCommand({
        Bucket: bucket,
        Key: storedUrl,
      }));

      if (!object.Body) {
        return res.status(404).json({ message: 'The attachment file is unavailable.' });
      }

      const safeDownloadName = String(message.attachmentName || 'attachment')
        .split(/[\\/]/).pop()!
        .replace(/[\r\n"]/g, '_').slice(0, 180) || 'attachment';

      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeDownloadName}"`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');

      const bytes = await object.Body.transformToByteArray();
      return res.status(200).send(Buffer.from(bytes));
    }

    let pathname = storedUrl;

    if (/^https?:\/\//i.test(storedUrl)) {
      try {
        pathname = new URL(storedUrl).pathname;
      } catch {
        return res.status(400).json({ message: 'Invalid attachment location.' });
      }
    }

    if (!pathname.startsWith('/uploads/')) {
      return res.status(400).json({
        message: 'This attachment format is not supported by Focus Downloads.',
      });
    }

    const filename = pathname.slice('/uploads/'.length);
    if (!filename || filename.includes('/') || filename.includes('\\') ||
        filename.includes('..') || filename === '.' || filename === '..') {
      return res.status(400).json({ message: 'Invalid attachment filename.' });
    }

    const safeDownloadName = String(message.attachmentName || filename)
      .split(/[\\/]/).pop()!
      .replace(/[\r\n"]/g, '_');

    return downloadLegacyFocusAttachment({
      filename,
      downloadName: safeDownloadName,
      mimeType: message.attachmentMimeType,
    }, res);
  } catch (error) {
    console.error('[Focus] Attachment download error:', error);
    return res.status(500).json({ message: 'Could not download this attachment.' });
  }
}
