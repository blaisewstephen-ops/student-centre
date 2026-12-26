import { Request, Response } from 'express';

import { User } from '../models/User';

export const DELETION_GRACE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

async function readScheduledDate(userId: string): Promise<Date | null> {
  const user: any = await User.findById(userId)
    .select('+deletionScheduledFor')
    .lean();
  return user?.deletionScheduledFor ?? null;
}

/** Returns the pending deletion date, or null when no request exists. */
export async function getDeletionStatus(req: Request, res: Response) {
  try {
    const deletionScheduledFor = await readScheduledDate(req.user!.userId);
    return res.status(200).json({ deletionScheduledFor });
  } catch (error) {
    console.error('[AccountDeletion] status failed:', error);
    return res.status(500).json({ message: 'Could not load your deletion status.' });
  }
}

/** Schedules deletion 30 days ahead. Repeating the request keeps the first date. */
export async function requestDeletion(req: Request, res: Response) {
  try {
    const userId = req.user!.userId;
    const now = new Date();

    await User.updateOne(
      { _id: userId, deletionScheduledFor: null },
      {
        $set: {
          deletionRequestedAt: now,
          deletionScheduledFor: new Date(now.getTime() + DELETION_GRACE_DAYS * DAY_MS),
          deletionReminder7Sent: false,
          deletionReminder1Sent: false,
        },
      }
    );

    const deletionScheduledFor = await readScheduledDate(userId);
    if (!deletionScheduledFor) {
      return res.status(404).json({ message: 'Account not found.' });
    }

    return res.status(200).json({ deletionScheduledFor });
  } catch (error) {
    console.error('[AccountDeletion] request failed:', error);
    return res.status(500).json({ message: 'Could not schedule account deletion.' });
  }
}

/** Cancels a pending deletion. Safe to call when nothing is pending. */
export async function withdrawDeletion(req: Request, res: Response) {
  try {
    await User.updateOne(
      { _id: req.user!.userId },
      {
        $unset: { deletionRequestedAt: 1, deletionScheduledFor: 1 },
        $set: { deletionReminder7Sent: false, deletionReminder1Sent: false },
      }
    );

    return res.status(200).json({ deletionScheduledFor: null });
  } catch (error) {
    console.error('[AccountDeletion] withdraw failed:', error);
    return res.status(500).json({ message: 'Could not withdraw the deletion request.' });
  }
}
