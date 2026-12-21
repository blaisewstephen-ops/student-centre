import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { Types } from 'mongoose';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';
import { TrackSource } from '@livekit/protocol';

import { CallInvitation } from '../models/CallInvitation';
import { Notification } from '../models/Notification';
import { User } from '../models/User';
import { sendExpoIncomingCallPush, sendExpoCallEndedPush } from '../utils/push';

const INVITATION_LIFETIME_MS = 60 * 1000;
const LIVEKIT_TOKEN_TTL = '10m';

function currentUserId(req: Request): string | null {
  const id = req.user?.userId;
  return id && Types.ObjectId.isValid(id) ? id : null;
}

function callIdFromRequest(req: Request): string | null {
  const id = req.params.callId;
  return typeof id === 'string' && Types.ObjectId.isValid(id) ? id : null;
}

function publicCall(call: any) {
  const value = call.toObject ? call.toObject() : { ...call };
  delete value.roomName;
  return value;
}

async function expireIfNecessary(call: any) {
  if (
    call.status === 'ringing' &&
    call.expiresAt &&
    new Date(call.expiresAt).getTime() <= Date.now()
  ) {
    const expiryResult = await CallInvitation.updateOne(
      {
        _id: call._id,
        status: 'ringing',
        expiresAt: { $lte: new Date() },
      },
      {
        $set: { status: 'expired', endedAt: new Date() },
        $unset: { activePairKey: 1 },
      }
    );

    // Only update the in-memory document if this request performed the expiry.
    // Another request may have accepted or ended the call concurrently.
    if (expiryResult.modifiedCount > 0) {
      call.status = 'expired';
      call.activePairKey = undefined;
    }
  }
  return call;
}

export async function createCallInvitation(req: Request, res: Response) {
  try {
    const callerId = currentUserId(req);
    const recipientId = req.body?.recipientId;
    const callType = req.body?.callType;

    if (!callerId) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    if (
      typeof recipientId !== 'string' ||
      !Types.ObjectId.isValid(recipientId) ||
      recipientId === callerId
    ) {
      return res.status(400).json({ message: 'A valid recipient is required.' });
    }

    if (callType !== 'audio' && callType !== 'video') {
      return res.status(400).json({ message: 'Call type must be audio or video.' });
    }

    const activePairKey = [callerId, recipientId].sort().join(':');

    const [caller, recipient] = await Promise.all([
      User.findById(callerId).select('displayName'),
      User.findById(recipientId).select('_id displayName'),
    ]);

    if (!caller) {
      return res.status(401).json({ message: 'Caller account not found.' });
    }

    if (!recipient) {
      return res.status(404).json({ message: 'Recipient not found.' });
    }

    const existing = await CallInvitation.findOne({
      status: { $in: ['ringing', 'active'] },
      $or: [
        { caller: callerId, recipient: recipientId },
        { caller: recipientId, recipient: callerId },
      ],
    });

    if (existing) {
      await expireIfNecessary(existing);
      if (existing.status === 'ringing' || existing.status === 'active') {
        return res.status(409).json({
          message: 'There is already an active or ringing call between these users.',
          call: publicCall(existing),
        });
      }
    }

    const call = await CallInvitation.create({
      caller: callerId,
      recipient: recipientId,
      participants: [
        { user: callerId, status: 'accepted', joinedAt: new Date() },
        { user: recipientId, status: 'invited' },
      ],
      callType,
      status: 'ringing',
      roomName: `sc-${randomUUID()}`,
      activePairKey,
      expiresAt: new Date(Date.now() + INVITATION_LIFETIME_MS),
    });

    const callerName = caller.displayName?.trim() || 'A student';

    try {
      await Notification.create({
        recipient: recipientId,
        sender: callerId,
        type: 'incoming_call',
        content: `${callerName} is calling you`,
        callId: call._id,
      });
    } catch (notificationError) {
      console.error('[Calls] Could not create in-app notification:', notificationError);
    }

    void sendExpoIncomingCallPush(
      recipientId,
      call._id.toString(),
      callerName,
      callType
    ).catch((pushError) => {
      console.error('[Calls] Incoming-call push failed:', pushError);
    });

    return res.status(201).json({
      message: 'Call invitation sent.',
      call: publicCall(call),
    });
  } catch (error: any) {
    if (error?.code === 11000) {
      return res.status(409).json({
        message: 'There is already an active or ringing call between these users.',
      });
    }
    console.error('[Calls] Create invitation failed:', error);
    return res.status(500).json({ message: 'Could not create call invitation.' });
  }
}

export async function getCallInvitation(req: Request, res: Response) {
  try {
    const userId = currentUserId(req);
    const callId = callIdFromRequest(req);

    if (!userId) return res.status(401).json({ message: 'Authentication required' });
    if (!callId) return res.status(400).json({ message: 'Invalid call ID' });

    const call = await CallInvitation.findOne({
      _id: callId,
      'participants.user': userId,
    })
      .populate('caller', 'displayName username avatarUrl')
      .populate('recipient', 'displayName username avatarUrl')
      .populate('participants.user', 'displayName username avatarUrl');

    if (!call) return res.status(404).json({ message: 'Call not found' });

    await expireIfNecessary(call);

    return res.status(200).json({ call: publicCall(call) });
  } catch (error) {
    console.error('[Calls] Get invitation failed:', error);
    return res.status(500).json({ message: 'Could not retrieve call.' });
  }
}

export async function acceptCallInvitation(req: Request, res: Response) {
  try {
    const userId = currentUserId(req);
    const callId = callIdFromRequest(req);

    if (!userId) return res.status(401).json({ message: 'Authentication required' });
    if (!callId) return res.status(400).json({ message: 'Invalid call ID' });

    const call = await CallInvitation.findOne({
      _id: callId,
      recipient: userId,
      status: 'ringing',
      expiresAt: { $gt: new Date() },
      participants: {
        $elemMatch: { user: userId, status: 'invited' },
      },
    });

    if (!call) {
      return res.status(409).json({
        message: 'This invitation has expired or is no longer available.',
      });
    }

    const updated = await CallInvitation.findOneAndUpdate(
      {
        _id: callId,
        recipient: userId,
        status: 'ringing',
        expiresAt: { $gt: new Date() },
        participants: {
          $elemMatch: { user: userId, status: 'invited' },
        },
      },
      {
        $set: {
          status: 'active',
          startedAt: new Date(),
          'participants.$.status': 'accepted',
          'participants.$.joinedAt': new Date(),
        },
      },
      { new: true }
    );

    if (!updated) {
      return res.status(409).json({ message: 'The invitation has already been answered.' });
    }

    return res.status(200).json({
      message: 'Call accepted.',
      call: publicCall(updated),
    });
  } catch (error) {
    console.error('[Calls] Accept invitation failed:', error);
    return res.status(500).json({ message: 'Could not accept the call.' });
  }
}

export async function declineCallInvitation(req: Request, res: Response) {
  try {
    const userId = currentUserId(req);
    const callId = callIdFromRequest(req);

    if (!userId) return res.status(401).json({ message: 'Authentication required' });
    if (!callId) return res.status(400).json({ message: 'Invalid call ID' });

    const call = await CallInvitation.findOneAndUpdate(
      {
        _id: callId,
        recipient: userId,
        status: 'ringing',
        expiresAt: { $gt: new Date() },
        participants: {
          $elemMatch: { user: userId, status: 'invited' },
        },
      },
      {
        $set: {
          status: 'declined',
          endedAt: new Date(),
          'participants.$.status': 'declined',
        },
        $unset: { activePairKey: 1 },
      },
      { new: true }
    );

    if (!call) {
      return res.status(409).json({
        message: 'This invitation has expired or has already been answered.',
      });
    }

    {
      const decliner = await User.findById(userId).select('displayName');
      void sendExpoCallEndedPush(
        String(call.caller),
        String(call._id),
        'declined',
        decliner?.displayName?.trim() || 'Student'
      ).catch(() => undefined);
    }

    return res.status(200).json({ message: 'Call declined.', call: publicCall(call) });
  } catch (error) {
    console.error('[Calls] Decline invitation failed:', error);
    return res.status(500).json({ message: 'Could not decline the call.' });
  }
}

async function removeLiveKitRoom(roomName: string) {
  const livekitUrl = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;

  if (!livekitUrl || !apiKey || !apiSecret) {
    console.error('[Calls] LiveKit room cleanup skipped: server configuration missing.');
    return;
  }

  try {
    const host = livekitUrl.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
    const roomService = new RoomServiceClient(host, apiKey, apiSecret);
    await roomService.deleteRoom(roomName);
  } catch (error) {
    console.error('[Calls] LiveKit room cleanup failed:', error);
  }
}

export async function endCall(req: Request, res: Response) {
  try {
    const userId = currentUserId(req);
    const callId = callIdFromRequest(req);

    if (!userId) return res.status(401).json({ message: 'Authentication required' });
    if (!callId) return res.status(400).json({ message: 'Invalid call ID' });

    const updated = await CallInvitation.findOneAndUpdate(
      {
        _id: callId,
        status: { $in: ['ringing', 'active'] },
        $or: [
          { caller: userId },
          {
            participants: {
              $elemMatch: { user: userId, status: 'accepted' },
            },
          },
        ],
      },
      {
        $set: { status: 'ended', endedAt: new Date() },
        $unset: { activePairKey: 1 },
      },
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({
        message: 'Active call not found or you are not authorized to end it.',
      });
    }

    await removeLiveKitRoom(updated.roomName);

    {
      const otherId =
        String(updated.caller) === String(userId)
          ? String(updated.recipient)
          : String(updated.caller);
      const endedBy = await User.findById(userId).select('displayName');
      void sendExpoCallEndedPush(
        otherId,
        String(updated._id),
        updated.startedAt ? 'ended' : 'missed',
        endedBy?.displayName?.trim() || 'Student'
      ).catch(() => undefined);
    }

    return res.status(200).json({
      message: 'Call ended.',
      call: publicCall(updated),
    });
  } catch (error) {
    console.error('[Calls] End call failed:', error);
    return res.status(500).json({ message: 'Could not end the call.' });
  }
}

export async function createCallAccessToken(req: Request, res: Response) {
  try {
    const userId = currentUserId(req);
    const callId = callIdFromRequest(req);

    if (!userId) return res.status(401).json({ message: 'Authentication required' });
    if (!callId) return res.status(400).json({ message: 'Invalid call ID' });

    const call = await CallInvitation.findOne({
      _id: callId,
      status: 'active',
      'participants.user': userId,
      participants: {
        $elemMatch: { user: userId, status: 'accepted' },
      },
    });

    if (!call) {
      return res.status(403).json({
        message: 'Only accepted participants can join this call.',
      });
    }

    const livekitUrl = process.env.LIVEKIT_URL;
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;

    if (!livekitUrl || !apiKey || !apiSecret) {
      return res.status(503).json({
        message: 'Calling service is not configured yet.',
        code: 'CALLING_NOT_CONFIGURED',
      });
    }

    const user = await User.findById(userId).select('displayName');
    if (!user) return res.status(401).json({ message: 'Account not found.' });

    const token = new AccessToken(apiKey, apiSecret, {
      identity: userId,
      name: user.displayName || 'Student',
      ttl: LIVEKIT_TOKEN_TTL,
    });

    token.addGrant({
      roomJoin: true,
      room: call.roomName,
      canSubscribe: true,
      canPublish: true,
      canPublishSources:
        call.callType === 'audio'
          ? [TrackSource.MICROPHONE]
          : [TrackSource.MICROPHONE, TrackSource.CAMERA],
      canPublishData: true,
    });

    const jwt = await token.toJwt();

    return res.status(200).json({
      serverUrl: livekitUrl,
      token: jwt,
      callType: call.callType,
      expiresIn: LIVEKIT_TOKEN_TTL,
    });
  } catch (error) {
    console.error('[Calls] Token generation failed:', error);
    return res.status(500).json({ message: 'Could not create call access token.' });
  }
}
