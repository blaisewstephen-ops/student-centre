import { AcademicCalendar } from '../models/AcademicCalendar';
import { AcademicProfile } from '../models/AcademicProfile';
import { Notification } from '../models/Notification';
import { sendExpoAcademicCalendarPushToUser } from '../utils/push';
import { planNudge } from '../utils/academic-calendar-nudges';

const PAGE_SIZE = 200;
const MAX_CALENDARS = 4000;
const TIME_BUDGET_MS = 20_000;

let running = false;

async function yearOfStudyFor(userId: unknown): Promise<string | null> {
  try {
    const profile: any = await (AcademicProfile as any)
      .findOne({ user: userId })
      .select('yearOfStudy')
      .lean();
    const value = String(profile?.yearOfStudy || '').trim();
    return value || null;
  } catch {
    return null;
  }
}

/** Sends at most one nudge to this student. Returns true when a notification was created. */
async function deliverNudge(calendar: any, now: Date): Promise<boolean> {
  const recipient = calendar?.user;
  if (!recipient) return false;

  // Cheap pass first: most calendars have nothing to send, and we skip the profile lookup for them.
  const candidate = planNudge(calendar, now, null);
  if (!candidate) return false;

  const alreadySent = await (Notification as any).exists({
    recipient,
    dedupeKey: candidate.dedupeKey,
  });
  if (alreadySent) return false;

  const plan = planNudge(calendar, now, await yearOfStudyFor(recipient));
  if (!plan) return false;

  let notification: any;
  try {
    notification = await Notification.create({
      recipient,
      type: 'academic_calendar',
      content: plan.content,
      dedupeKey: plan.dedupeKey,
    } as any);
  } catch (error: any) {
    // Another run created it first.
    if (error?.code === 11000) return false;
    throw error;
  }

  try {
    await sendExpoAcademicCalendarPushToUser(String(recipient), plan.pushBody, plan.title, {
      type: 'academic_calendar',
      academicNudge: plan.kind,
      notificationId: String((notification as any)._id),
    });
  } catch (error) {
    // The in-app notification exists; a failed push is logged, not retried.
    console.error(
      '[CalendarNudges] Push failed:',
      error instanceof Error ? error.message : String(error),
    );
  }

  return true;
}

export async function processAcademicCalendarNudges(): Promise<void> {
  if (running) return;
  running = true;

  const startedAt = Date.now();
  const now = new Date();
  let checked = 0;
  let sent = 0;

  try {
    let lastId: unknown = null;

    while (checked < MAX_CALENDARS && Date.now() - startedAt < TIME_BUDGET_MS) {
      const filter: Record<string, unknown> = {
        semesterStatus: 'holiday',
        lastCompletedSemester: { $gte: 1 },
      };
      if (lastId) filter._id = { $gt: lastId };

      const page: any[] = await (AcademicCalendar as any)
        .find(filter)
        .sort({ _id: 1 })
        .limit(PAGE_SIZE)
        .lean();

      if (!page.length) break;

      for (const calendar of page) {
        checked++;
        try {
          if (await deliverNudge(calendar, now)) sent++;
        } catch (error) {
          console.error(
            '[CalendarNudges] Calendar failed:',
            String(calendar?._id),
            error instanceof Error ? error.message : String(error),
          );
        }
      }

      lastId = page[page.length - 1]._id;
      if (page.length < PAGE_SIZE) break;
    }

    if (sent > 0) {
      console.log(`[CalendarNudges] Sent ${sent} nudge(s) after checking ${checked} calendar(s).`);
    }
  } finally {
    running = false;
  }
}
