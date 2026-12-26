import { User } from '../models/User';
import { Notification } from '../models/Notification';
import { sendExpoAcademicCalendarPushToUser } from '../utils/push';
import { purgeUser } from '../services/account-purge.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const PURGE_BATCH = 2;
const REMINDER_BATCH = 50;

function formatDate(date: Date): string {
  return date.toLocaleDateString('en-GB', {
    timeZone: 'Africa/Nairobi',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

async function sendReminder(user: any, kind: '7d' | '1d'): Promise<void> {
  const flag = kind === '7d' ? 'deletionReminder7Sent' : 'deletionReminder1Sent';
  const scheduledFor: Date = user.deletionScheduledFor;

  // Claim first so a reminder is sent at most once, even if a tick is retried.
  const claimed = await User.updateOne(
    { _id: user._id, deletionScheduledFor: scheduledFor, [flag]: { $ne: true } } as any,
    { $set: { [flag]: true, ...(kind === '1d' ? { deletionReminder7Sent: true } : {}) } } as any
  );
  if (!claimed.modifiedCount) return;

  const date = formatDate(scheduledFor);
  const title = kind === '7d' ? 'Account deletion in 7 days' : 'Account deletion tomorrow';
  const content = kind === '7d'
    ? `Your account will be deleted on ${date}. Changed your mind? Open Security and Privacy to withdraw the request.`
    : `Your account will be deleted tomorrow (${date}). Tap to open Security and Privacy and withdraw the request if you want to keep it.`;

  const notification = await Notification.create({
    recipient: user._id,
    type: 'account_deletion',
    content,
    dedupeKey: `account_deletion:${user._id}:${scheduledFor.getTime()}:${kind}`,
  } as any);

  try {
    await sendExpoAcademicCalendarPushToUser(String(user._id), content, title, {
      type: 'account_deletion',
      notificationId: String((notification as any)._id),
    });
  } catch (error) {
    console.error(
      '[AccountDeletion] Reminder push failed:',
      error instanceof Error ? error.message : String(error)
    );
  }
}

async function processReminders(now: Date): Promise<void> {
  const upcoming: any[] = await User.find({
    deletionScheduledFor: { $gt: now, $lte: new Date(now.getTime() + 7 * DAY_MS) },
  })
    .select('+deletionScheduledFor +deletionReminder7Sent +deletionReminder1Sent')
    .limit(REMINDER_BATCH)
    .lean();

  for (const user of upcoming) {
    const remaining = user.deletionScheduledFor.getTime() - now.getTime();
    if (remaining <= DAY_MS && !user.deletionReminder1Sent) {
      await sendReminder(user, '1d');
    } else if (remaining > DAY_MS && !user.deletionReminder7Sent) {
      await sendReminder(user, '7d');
    }
  }
}

async function processDeletions(now: Date): Promise<void> {
  const due: any[] = await User.find({ deletionScheduledFor: { $lte: now } })
    .select('_id +deletionScheduledFor')
    .limit(PURGE_BATCH)
    .lean();

  for (const user of due) {
    try {
      const report = await purgeUser(String(user._id), { dryRun: false, requireDue: true });
      console.log('[AccountDeletion] Purged account', String(user._id), {
        stepsRun: report.steps.length,
        storageKeys: report.storageKeys,
      });
    } catch (error) {
      console.error(
        '[AccountDeletion] Purge failed for',
        String(user._id),
        error instanceof Error ? error.message : String(error)
      );
    }
  }
}

export async function processAccountDeletions(): Promise<void> {
  const now = new Date();
  await processReminders(now);
  await processDeletions(now);
}
