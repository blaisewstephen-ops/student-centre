import { AcademicCalendar } from '../models/AcademicCalendar';
import { Election } from '../models/Election';
import { Notification } from '../models/Notification';
import { sendExpoAcademicCalendarPushToUser } from '../utils/push';
import { clip } from '../utils/academic-calendar-nudges';

/**
 * A class representative or assistant class representative serves until their semester ends.
 * The semester ends when the student's academic calendar moves to holiday, which uses the end
 * date they entered or the one borrowed from classmates. From then on the election no longer
 * counts as a standing leader, so the position can be contested again next semester.
 */

const BATCH_SIZE = 300;

let running = false;
let cursor: unknown = null;

function positionLabel(position: unknown): string {
  return position === 'class_representative' ? 'Class Representative' : 'Assistant Class Representative';
}

async function endLeadership(election: any, now: Date): Promise<boolean> {
  // Conditional update: a repeated or concurrent run cannot end the same term twice.
  const result: any = await (Election as any).updateOne(
    { _id: election._id, status: 'completed', leadershipEndedAt: { $exists: false } },
    { $set: { leadershipEndedAt: now } },
  );
  if (!result || result.modifiedCount !== 1) return false;

  const recipient = election.winningCandidate;
  const title = 'Leadership term ended';
  const content = `Your term as ${positionLabel(election.position)} for ${election.unit} has ended with the semester. You can stand again in next semester’s election.`;

  try {
    const notification: any = await (Notification as any).create({
      recipient,
      type: 'academic_calendar',
      content,
      dedupeKey: `leadership_ended:${String(election._id)}`,
    } as any);

    await sendExpoAcademicCalendarPushToUser(String(recipient), clip(content), title, {
      type: 'academic_calendar',
      leadershipEnded: 'true',
      notificationId: String(notification?._id),
    });
  } catch (error: any) {
    // The term has ended either way; a missed notification is only logged.
    if (error?.code !== 11000) {
      console.error(
        '[LeadershipExpiry] Notification failed:',
        String(election._id),
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  return true;
}

export async function processLeadershipExpiry(): Promise<void> {
  if (running) return;
  running = true;

  try {
    const filter: Record<string, unknown> = {
      status: 'completed',
      winningCandidate: { $exists: true, $ne: null },
      leadershipEndedAt: { $exists: false },
    };
    if (cursor) filter._id = { $gt: cursor };

    const batch: any[] = await (Election as any)
      .find(filter)
      .sort({ _id: 1 })
      .limit(BATCH_SIZE)
      .select('_id unit position winningCandidate')
      .lean();

    // A full batch means there may be more: continue from here on the next run.
    cursor = batch.length === BATCH_SIZE ? batch[batch.length - 1]._id : null;
    if (!batch.length) return;

    const winnerIds = Array.from(new Set(batch.map((election) => String(election.winningCandidate))));
    const onHoliday: any[] = await (AcademicCalendar as any)
      .find({ user: { $in: winnerIds }, semesterStatus: 'holiday' })
      .select('user')
      .lean();
    const holidayUsers = new Set(onHoliday.map((calendar) => String(calendar.user)));

    const now = new Date();
    let ended = 0;

    for (const election of batch) {
      if (!holidayUsers.has(String(election.winningCandidate))) continue;
      try {
        if (await endLeadership(election, now)) ended++;
      } catch (error) {
        console.error(
          '[LeadershipExpiry] Election failed:',
          String(election._id),
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    if (ended > 0) console.log(`[LeadershipExpiry] Ended ${ended} leadership term(s).`);
  } finally {
    running = false;
  }
}
