import { startWorkerLoop } from './worker-lifecycle';
import { AcademicProfile } from '../models/AcademicProfile';
import { Event } from '../models/Event';
import { Timetable } from '../models/Timetable';
import * as TimetableEventSync from '../services/timetable-event-sync';
import { EventConferenceRoom } from '../models/EventConferenceRoom';
import { RoomServiceClient } from 'livekit-server-sdk';
import { EventAttendee } from '../models/EventAttendee';
import { Notification } from '../models/Notification';
import { ReminderDelivery } from '../models/ReminderDelivery';
import {
  sendExpoEventReminderPushToUser,
  sendExpoEventEndedPushToUser,
} from '../utils/push';

const POLL_INTERVAL_MS = 10_000;
const LEASE_MS = 60_000;
const MAX_ATTEMPTS = 5;
const RETRY_DELAY_MS = 15_000;
const BATCH_LIMIT = 50;

let running = false;
let workerStarted = false;
let stopWorker: (() => Promise<void>) | null = null;

export async function processOneDueReminder(): Promise<boolean> {
  const now = new Date();
  const claimedLeaseUntil = new Date(now.getTime() + LEASE_MS);

  const delivery = await ReminderDelivery.findOneAndUpdate(
    {
      $or: [
        { status: 'pending', scheduledFor: { $lte: now } },
        { status: 'processing', leaseUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        status: 'processing',
        leaseUntil: claimedLeaseUntil,
      },
      $inc: { attempts: 1 },
    },
    {
      new: true,
      sort: { scheduledFor: 1 },
    }
  );

  if (!delivery) return false;

  const claimFilter = {
    _id: delivery._id,
    status: 'processing' as const,
    leaseUntil: claimedLeaseUntil,
  };

  try {
    const event = await Event.findById(delivery.sourceId);

    const currentOccurrence = event?.startAt?.toISOString();
    const stillConfigured = Boolean(
      event &&
      event.status === 'active' &&
      currentOccurrence === delivery.occurrenceKey &&
      (event.reminderOffsets || []).includes(delivery.offsetMinutes)
    );

    if (!stillConfigured || !event) {
      await ReminderDelivery.updateOne(
        claimFilter,
        {
          $set: {
            status: 'failed',
            lastError: 'Event was deleted, cancelled, or its reminder changed.',
          },
          $unset: { leaseUntil: 1 },
        }
      );
      return true;
    }

    const recipientId = delivery.recipient.toString();
    const offset = delivery.offsetMinutes;
    const linkedTimetable = event.timetableId && event.timetableEntryId
      ? await Timetable.findById(event.timetableId).select('kind').lean()
      : null;
    const isTimetableReminder = Boolean(event.timetableId && event.timetableEntryId);
    const isStudyReminder = linkedTimetable?.kind === 'study';
    const isExamReminder = linkedTimetable?.kind === 'exam';
    const isClassReminder = isTimetableReminder && !isStudyReminder && !isExamReminder;
    const content = (
      isExamReminder
        ? offset === 0
          ? `Your ${event.title} exam starts now`
          : `Your ${event.title} exam starts in ${offset} minutes`
        : isStudyReminder
          ? offset === 0
            ? `Your ${event.title} session starts now`
            : `Your ${event.title} session starts in ${offset} minutes`
          : isTimetableReminder
            ? offset === 0
              ? `Your ${event.title} class starts now`
              : `Your ${event.title} class starts in ${offset} minutes`
            : offset === 0
              ? `Your event "${event.title}" starts now.`
              : `Your event "${event.title}" starts in ${offset} minute${offset === 1 ? '' : 's'}.`
    ).slice(0, 200);

    const dedupeKey = [
      'event-reminder',
      event._id.toString(),
      delivery.occurrenceKey,
      recipientId,
      String(offset),
    ].join(':');

    try {
      await Notification.create({
        recipient: delivery.recipient,
        type: 'event',
        content,
        eventId: event._id,
        eventTitle: event.title,
        eventThumbnailUrl: event.thumbnailUrl,
        eventAction: 'reminder',
        eventStartAt: event.startAt,
        eventEndAt: event.endAt,
        dedupeKey,
      });
    } catch (error: any) {
      // The dedupe key protects the in-app notification. A duplicate
      // still needs to proceed to any unfinished device-push attempt.
      if (error?.code !== 11000) throw error;
    }

    const notificationProgress = await ReminderDelivery.updateOne(
      claimFilter,
      { $set: { notificationCreatedAt: new Date() } }
    );
    if (notificationProgress.matchedCount === 0) return true;

    // Push completion is tracked independently from notification creation.
    // This allows a retry to send the push even if the in-app notification
    // was successfully created during an earlier attempt.
    if (!delivery.pushCompletedAt) {
      const pushAttemptProgress = await ReminderDelivery.updateOne(
        claimFilter,
        { $inc: { pushAttempts: 1 } }
      );
      if (pushAttemptProgress.matchedCount === 0) return true;

    const pushAccepted = isClassReminder
      ? await sendExpoEventReminderPushToUser(
          recipientId,
          event._id.toString(),
          content,
          'Class Reminder'
        )
      : await sendExpoEventReminderPushToUser(
          recipientId,
          event._id.toString(),
          content
        );

      const pushCompletion = await ReminderDelivery.updateOne(
        claimFilter,
        {
          $set: {
            pushCompletedAt: new Date(),
            pushOutcome: pushAccepted ? 'accepted' : 'no_tokens',
          },
          $unset: { pushLastError: 1 },
        }
      );
      if (pushCompletion.matchedCount === 0) return true;
    }

    await ReminderDelivery.updateOne(
      claimFilter,
      {
        $set: {
          status: 'sent',
          sentAt: new Date(),
        },
        $unset: { leaseUntil: 1, lastError: 1 },
      }
    );
  } catch (error: any) {
    const message = String(error?.message || error || 'Unknown reminder error')
      .slice(0, 500);

    const errorProgress = await ReminderDelivery.updateOne(
      claimFilter,
      { $set: { pushLastError: message } }
    );
    if (errorProgress.matchedCount === 0) return true;

    if (delivery.attempts >= MAX_ATTEMPTS) {
      await ReminderDelivery.updateOne(
        claimFilter,
        {
          $set: { status: 'failed', lastError: message },
          $unset: { leaseUntil: 1 },
        }
      );
    } else {
      await ReminderDelivery.updateOne(
        claimFilter,
        {
          $set: {
            status: 'pending',
            scheduledFor: new Date(Date.now() + RETRY_DELAY_MS),
            lastError: message,
          },
          $unset: { leaseUntil: 1 },
        }
      );
    }

    console.error('[EventReminders] Delivery failed:', message);
  }

  return true;
}

function normalizeUnit(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
}

function escapeUnitRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}


/**
 * Close event-conference rooms after their scheduled end time.
 * Failed LiveKit deletions remain eligible for retry on the next cycle.
 */
async function processDueEventConferenceClosures(): Promise<void> {
  const now = new Date();

  const events = await Event.find({
    status: 'active',
    isVideoConference: true,
    endAt: { $exists: true, $ne: null, $lte: now },
    conferenceClosedAt: { $exists: false },
  }).sort({ endAt: 1 }).limit(BATCH_LIMIT);

  for (const event of events) {
    try {
      const roomRecord = await EventConferenceRoom.findOne({
        event: event._id,
      });

      if (roomRecord) {
        const livekitUrl = process.env.LIVEKIT_URL;
        const apiKey = process.env.LIVEKIT_API_KEY;
        const apiSecret = process.env.LIVEKIT_API_SECRET;

        if (!livekitUrl || !apiKey || !apiSecret) {
          throw new Error('LiveKit server configuration is missing.');
        }

        const host = livekitUrl
          .replace(/^wss:/i, 'https:')
          .replace(/^ws:/i, 'http:');

        const roomService = new RoomServiceClient(host, apiKey, apiSecret);
        await roomService.deleteRoom(roomRecord.roomName);
      }

      await Event.updateOne(
        {
          _id: event._id,
          conferenceClosedAt: { $exists: false },
        },
        { $set: { conferenceClosedAt: new Date() } },
      );
    } catch (error: any) {
      console.error(
        '[EventReminders] Event conference closure failed:',
        event._id.toString(),
        error?.message || error,
      );
    }
  }
}

/**
 * Notify each event recipient once when the event's end time passes.
 * Notification dedupe keys make retries safe if processing is interrupted.
 */
export async function processDueEndedEvents(): Promise<void> {
  const now = new Date();

  const events = await Event.find({
    status: 'active',
    endAt: { $exists: true, $ne: null, $lte: now },
    endedNotifiedAt: { $exists: false },
  }).sort({ endAt: 1 }).limit(BATCH_LIMIT);

  for (const event of events) {
    try {
      const linkedTimetable = event.timetableId && event.timetableEntryId
        ? await Timetable.findById(event.timetableId)
        : null;

      const recipients = new Set<string>();
      recipients.add(event.createdBy.toString());

      if (event.scope === 'personal') {
        const attendees = await EventAttendee.find({
          event: event._id,
          hiddenAt: null,
        }).select('user').lean();

        attendees.forEach((attendee) => {
          recipients.add(String(attendee.user));
        });
      } else if (
        event.scope === 'unit' &&
        event.institution &&
        event.courseUnit
      ) {
        const profiles = await AcademicProfile.find({
          institution: {
            $regex: `^${escapeUnitRegex(event.institution.trim())}$`,
            $options: 'i',
          },
        }).select('user mainUnits commonUnits otherUnits').lean();

        const targetUnit = normalizeUnit(event.courseUnit);

        profiles.forEach((profile) => {
          const units = [
            ...(profile.mainUnits || []),
            ...(profile.commonUnits || []),
            ...(profile.otherUnits || []),
          ];

          if (units.some((unit) => normalizeUnit(unit) === targetUnit)) {
            recipients.add(String(profile.user));
          }
        });
      }

      for (const recipientId of recipients) {
        const dedupeKey = [
          'event-ended',
          event._id.toString(),
          recipientId,
        ].join(':');

        try {
          await Notification.create({
            recipient: recipientId,
            type: 'event',
            content: linkedTimetable?.kind === 'exam'
              ? `Your ${event.title} exam ended`
              : linkedTimetable?.kind === 'study'
                ? `Your ${event.title} session just ended`
                : event.timetableId && event.timetableEntryId
                  ? `Your ${event.title} class ended`
                  : `The event "${event.title}" has ended`,
            eventId: event._id,
            eventTitle: event.title,
            eventThumbnailUrl: event.thumbnailUrl,
            eventAction: 'ended',
            eventStartAt: event.startAt,
            eventEndAt: event.endAt,
            dedupeKey,
            endedPushStatus: 'pending',
            endedPushAttempts: 0,
          });
        } catch (error: any) {
          if (error?.code !== 11000) throw error;
        }
      }

      // Exams are one-off events: expire the completed occurrence first,
      // then synchronize only to create a genuinely changed future occurrence.
      // An unchanged historical occurrence remains protected by its expired key.
      if (linkedTimetable?.kind === 'exam') {
        await Event.updateOne(
          {
            _id: event._id,
            status: 'active',
            endedNotifiedAt: { $exists: false },
          },
          {
            $set: {
              status: 'expired',
              endedNotifiedAt: new Date(),
            },
          }
        );

        const examEntryStillExists = Boolean(
          !linkedTimetable.isArchived &&
          linkedTimetable.entries.some(
            (entry) => String(entry._id) === String(event.timetableEntryId)
          )
        );

        if (examEntryStillExists) {
          await TimetableEventSync.synchronizeTimetableEvents(linkedTimetable);
        }
        continue;
      }

      // Generate the next weekly occurrence only for a still-active
      // timetable whose original lesson entry still exists.
      if (event.timetableId && event.timetableEntryId) {
        const timetable = linkedTimetable;

        const entryStillExists = Boolean(
          timetable &&
          timetable.entries.some(
            (entry) => String(entry._id) === String(event.timetableEntryId)
          )
        );

        if (timetable && !timetable.isArchived && entryStillExists) {
          await TimetableEventSync.synchronizeTimetableEvents(timetable);
        }
      }

      // Mark completion only after recurrence synchronization succeeds.
      // If synchronization fails, the ended Event remains eligible for retry.
      await Event.updateOne(
        { _id: event._id, endedNotifiedAt: { $exists: false } },
        { $set: { endedNotifiedAt: new Date() } },
      );
    } catch (error: any) {
      console.error(
        '[EventReminders] Ended-event notification failed:',
        event._id.toString(),
        error?.message || error,
      );
    }
  }
}

/**
 * Deliver queued ended-event pushes independently of Event status.
 * This allows retries to continue after one-off exams become expired.
 */
export async function processPendingEndedPushes(): Promise<void> {
  for (let count = 0; count < BATCH_LIMIT; count += 1) {
    const now = new Date();
    const claimedLeaseUntil = new Date(now.getTime() + LEASE_MS);
    const notification = await Notification.findOneAndUpdate(
      {
        eventAction: 'ended',
        $or: [
          {
            endedPushStatus: 'pending',
            endedPushAttempts: { $lt: MAX_ATTEMPTS },
            $or: [
              { endedPushNextAttemptAt: { $exists: false } },
              { endedPushNextAttemptAt: { $lte: now } },
            ],
          },
          {
            endedPushStatus: 'processing',
            endedPushLeaseUntil: { $lte: now },
          },
        ],
      },
      {
        $set: {
          endedPushStatus: 'processing',
          endedPushLeaseUntil: claimedLeaseUntil,
        },
        $inc: { endedPushAttempts: 1 },
      },
      {
        new: true,
        sort: { createdAt: 1 },
      },
    );

    if (!notification) break;

    const claimFilter = {
      _id: notification._id,
      endedPushStatus: 'processing' as const,
      endedPushLeaseUntil: claimedLeaseUntil,
    };

    const attempts = Number(notification.endedPushAttempts || 0);
    if (attempts > MAX_ATTEMPTS) {
      await Notification.updateOne(
        claimFilter,
        {
          $set: {
            endedPushStatus: 'failed',
            endedPushLastError: 'Push retry limit reached after an interrupted attempt.',
          },
          $unset: {
            endedPushLeaseUntil: 1,
            endedPushNextAttemptAt: 1,
          },
        },
      );
      continue;
    }

    try {
      const accepted = await sendExpoEventEndedPushToUser(
        notification.recipient.toString(),
        notification.eventId?.toString() || '',
        notification.eventTitle || 'Event',
      );

      await Notification.updateOne(
        claimFilter,
        {
          $set: {
            endedPushStatus: accepted ? 'sent' : 'no_tokens',
          },
          $unset: {
            endedPushLeaseUntil: 1,
            endedPushNextAttemptAt: 1,
            endedPushLastError: 1,
          },
        },
      );
    } catch (error: any) {
      const message = String(error?.message || error).slice(0, 500);
      const exhausted = attempts >= MAX_ATTEMPTS;

      await Notification.updateOne(
        claimFilter,
        {
          $set: {
            endedPushStatus: exhausted ? 'failed' : 'pending',
            endedPushLastError: message,
            ...(exhausted
              ? {}
              : {
                  endedPushNextAttemptAt: new Date(
                    Date.now() + RETRY_DELAY_MS,
                  ),
                }),
          },
          $unset: { endedPushLeaseUntil: 1 },
        },
      );

      console.error(
        '[EventReminders] Ended-event push failed:',
        notification._id.toString(),
        message,
      );
    }
  }
}

export async function processPendingTimetableEventSyncs(): Promise<void> {
  const now = new Date();

  const timetables = await Timetable.find({
    eventSyncPending: true,
    $or: [
      { eventSyncLeaseUntil: { $exists: false } },
      { eventSyncLeaseUntil: null },
      { eventSyncLeaseUntil: { $lte: now } },
    ],
  }).sort({ updatedAt: 1 }).limit(10);

  for (const timetable of timetables) {
    try {
      await TimetableEventSync.synchronizeTimetableEvents(timetable, true);
    } catch (error: any) {
      console.error(
        '[EventReminders] Timetable Event recovery failed:',
        timetable._id.toString(),
        error?.message || error,
      );
    }
  }
}

async function processDueReminders(): Promise<void> {
  if (running) return;
  running = true;

  try {
    // Recovery is isolated so a database or timetable sync failure cannot
    // prevent conventional Event reminders from being processed.
    try {
      await processPendingTimetableEventSyncs();
    } catch (error) {
      console.error('[EventReminders] Timetable recovery scan failed:', error);
    }

    await processDueEventConferenceClosures();
    await processDueEndedEvents();
    await processPendingEndedPushes();

    for (let count = 0; count < BATCH_LIMIT; count += 1) {
      const processed = await processOneDueReminder();
      if (!processed) break;
    }
  } catch (error) {
    console.error('[EventReminders] Worker cycle failed:', error);
  } finally {
    running = false;
  }
}

export function startEventReminderWorker(): void {
  if (workerStarted) return;

  workerStarted = true;
  console.log('[EventReminders] Worker started.');

  stopWorker = startWorkerLoop(processDueReminders, POLL_INTERVAL_MS, 'EventReminders');
}

export async function stopEventReminderWorker(): Promise<void> {
  if (!stopWorker) return;

  const stop = stopWorker;
  stopWorker = null;
  await stop();
  workerStarted = false;
}
