import { Event } from '../models/Event';
import { ITimetable, ITimetableEntry, Timetable } from '../models/Timetable';
import { User } from '../models/User';
import { scheduleEventReminders } from './event-reminder-scheduler';

function calendarDateInTimezone(value: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);

  const values: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }

  return `${values.year}-${values.month}-${values.day}`;
}

function subtractCalendarDays(value: string, days: number): string {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day - days));
  return date.toISOString().slice(0, 10);
}

async function findClassTimetableExpiry(
  timetable: ITimetable,
): Promise<{ cutoffDate: string; timezone: string } | null> {
  if (timetable.kind !== 'class') return null;

  const filter: Record<string, unknown> = {
    kind: 'exam',
    scope: timetable.scope,
    isArchived: false,
    examStartDate: { $type: 'string' },
  };

  if (timetable.scope === 'personal') {
    filter.createdBy = timetable.createdBy;
  } else {
    if (!timetable.institutionKey || !timetable.courseUnitKey) return null;
    filter.institutionKey = timetable.institutionKey;
    filter.courseUnitKey = timetable.courseUnitKey;
  }

  const exams = await Timetable.find(filter).sort({ examStartDate: 1 });
  const matchingExam = exams.find((exam) =>
    typeof exam.examStartDate === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(exam.examStartDate)
  );

  if (!matchingExam?.examStartDate) return null;

  return {
    cutoffDate: subtractCalendarDays(matchingExam.examStartDate, 7),
    timezone: matchingExam.timezone || 'Africa/Nairobi',
  };
}

/**
 * Recalculate matching class timetables immediately after an exam timetable
 * is created or updated. A missing active exam means no class expiry applies.
 */
export async function synchronizeClassTimetablesForExam(
  examTimetable: ITimetable,
): Promise<void> {
  if (examTimetable.kind !== 'exam') return;

  const filter: Record<string, unknown> = {
    kind: 'class',
    scope: examTimetable.scope,
    isArchived: false,
  };

  if (examTimetable.scope === 'personal') {
    filter.createdBy = examTimetable.createdBy;
  } else {
    if (!examTimetable.institutionKey || !examTimetable.courseUnitKey) return;
    filter.institutionKey = examTimetable.institutionKey;
    filter.courseUnitKey = examTimetable.courseUnitKey;
  }

  const classTimetables = await Timetable.find(filter);
  for (const classTimetable of classTimetables) {
    await synchronizeTimetableEvents(classTimetable);
  }
}

import {
  calculateExamTimetableOccurrence,
  calculateNextTimetableOccurrence,
} from './timetable-occurrence';

function entryId(entry: ITimetableEntry): string {
  return String(entry._id);
}

function occurrenceKey(
  timetableId: string,
  lessonEntryId: string,
  localDateKey: string
): string {
  return `${timetableId}:${lessonEntryId}:${localDateKey}`;
}

async function cancelEvent(event: InstanceType<typeof Event>): Promise<void> {
  const wasActive = event.status !== 'cancelled';

  // A cancelled occurrence must release its unique key so that the same
  // timetable occurrence can be generated again if the timetable is restored.
  // Keep the Event and timetable linkage as historical records.
  if (!wasActive && !event.timetableOccurrenceKey) return;

  event.status = 'cancelled';

  // Clean up pending reminders before persisting cancellation. If cleanup
  // fails, the database record retains its active status and occurrence key,
  // allowing the pending timetable sync to retry the whole operation.
  await scheduleEventReminders(event, { throwOnError: true });

  event.timetableOccurrenceKey = undefined;
  await event.save();
}

async function releaseCancelledOccurrenceKeys(timetableId: string): Promise<void> {
  const cancelledEvents = await Event.find({
    timetableId,
    status: 'cancelled',
    timetableOccurrenceKey: { $type: 'string' },
  });

  for (const event of cancelledEvents) {
    await cancelEvent(event);
  }
}

export async function cancelUpcomingTimetableEvents(
  timetableId: string
): Promise<void> {
  await releaseCancelledOccurrenceKeys(timetableId);

  const now = new Date();
  const events = await Event.find({
    timetableId,
    status: 'active',
    startAt: { $gt: now },
  });

  for (const event of events) {
    await cancelEvent(event);
  }
}

export async function synchronizeTimetableEvents(
  timetable: ITimetable,
  requirePending = false
): Promise<void> {
  const timetableId = timetable._id.toString();
  const version = timetable.updatedAt;
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + 5 * 60 * 1000);

  const claimFilter = {
    _id: timetable._id,
    updatedAt: version,
    ...(requirePending ? { eventSyncPending: true } : {}),
    $or: [
      { eventSyncLeaseUntil: { $exists: false } },
      { eventSyncLeaseUntil: null },
      { eventSyncLeaseUntil: { $lte: now } },
    ],
  };

  const claimed = await Timetable.findOneAndUpdate(
    claimFilter,
    {
      $set: {
        eventSyncPending: true,
        eventSyncLeaseUntil: leaseUntil,
      },
    },
    { new: true, timestamps: false }
  );

  if (!claimed) return;
  timetable = claimed;

  const finishSync = async (): Promise<void> => {
    const result = await Timetable.updateOne(
      {
        _id: timetable._id,
        updatedAt: version,
        eventSyncLeaseUntil: leaseUntil,
      },
      {
        $set: { eventSyncPending: false },
        $unset: { eventSyncLeaseUntil: 1 },
      },
      { timestamps: false }
    );

    // A newer timetable edit won the race. Release only this run's lease;
    // preserve the newer edit's pending flag.
    if (!result.matchedCount) {
      await Timetable.updateOne(
        { _id: timetable._id, eventSyncLeaseUntil: leaseUntil },
        { $unset: { eventSyncLeaseUntil: 1 } },
        { timestamps: false }
      );
    }
  };

  try {
    if (timetable.isArchived) {
      await cancelUpcomingTimetableEvents(timetableId);
      await finishSync();
      return;
    }

  // Release keys left by older versions before generating new occurrences.
  await releaseCancelledOccurrenceKeys(timetableId);

  const creator = await User.findById(timetable.createdBy)
    .select('displayName')
    .lean();

  const creatorName = creator?.displayName?.trim();
  if (!creatorName) {
    throw new Error('Timetable creator has no valid display name.');
  }

  const validEntryIds = timetable.entries.map(entryId);

  // Cancel upcoming Events belonging to entries removed from the timetable.
  const removedFilter: Record<string, unknown> = {
    timetableId,
    status: 'active',
    startAt: { $gt: now },
  };

  if (validEntryIds.length) {
    removedFilter.timetableEntryId = { $nin: validEntryIds };
  }

  const removedEvents = await Event.find(removedFilter);
  for (const event of removedEvents) {
    await cancelEvent(event);
  }

  if (timetable.kind === 'exam') {
    for (const entry of timetable.entries) {
      if (!entry.examDate) {
        throw new Error('Exam timetable entries must include an exam date.');
      }

      const id = entryId(entry);
      const normalizedExamTitle = entry.title.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
      const durationException = (timetable.durationExceptions || []).find(
        (item) =>
          item.courseUnit.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
          === normalizedExamTitle
      );

      const occurrence = calculateExamTimetableOccurrence(
        {
          examDate: entry.examDate,
          startTime: entry.startTime,
          durationMinutes:
            durationException?.durationMinutes ??
            entry.durationMinutes ??
            timetable.lessonDurationMinutes,
        },
        timetable.timezone
      );

      const key = occurrenceKey(timetableId, id, occurrence.localDateKey);

      // Load active records before checking the historical occurrence so
      // stale active Events cannot survive an already-expired occurrence.
      const existingEvents = await Event.find({
        timetableId,
        timetableEntryId: entry._id,
        status: 'active',
      }).sort({ startAt: 1 });

      // An expired occurrence is historical and must never be reactivated.
      const matchingOccurrence = await Event.findOne({
        timetableOccurrenceKey: key,
      });

      if (matchingOccurrence?.status === 'expired') {
        for (const staleEvent of existingEvents) {
          await cancelEvent(staleEvent);
        }
        continue;
      }

      let event = matchingOccurrence?.status === 'active'
        ? matchingOccurrence
        : existingEvents[0] || null;

      // Do not rewrite an event whose end has already passed. The end worker
      // must process its notifications and mark it expired.
      if (event && event.endAt && event.endAt <= now) {
        continue;
      }

      // A past exam without an existing event is historical input, not a
      // reason to create a new active event or reminder.
      if (!event && occurrence.endAt <= now) {
        continue;
      }

      for (const duplicate of existingEvents) {
        if (event && String(duplicate._id) === String(event._id)) continue;
        await cancelEvent(duplicate);
      }

      if (!event) {
        event = new Event({
          timetableId,
          timetableEntryId: entry._id,
          createdBy: timetable.createdBy,
        });
      }

      event.title = entry.title;
      event.scope = timetable.scope;
      event.institution = timetable.institution;
      event.institutionKey = timetable.institutionKey;
      event.courseUnit = timetable.courseUnit;
      event.courseUnitKey = timetable.courseUnitKey;
      event.timetableOccurrenceKey = key;
      event.host = entry.host?.trim() || creatorName;
      event.venue = entry.venue;
      event.startAt = occurrence.startAt;
      event.endAt = occurrence.endAt;
      event.timezone = timetable.timezone;
      event.reminderOffsets = [...timetable.reminderOffsets];
      event.status = 'active';

      await event.save();
      await scheduleEventReminders(event, { throwOnError: true });
    }

    await finishSync();
    return;
  }

  // Only class timetables are bounded by an associated exam timetable.
  // Study timetable recurrence remains unchanged.
  const classExpiry = timetable.kind === 'class'
    ? await findClassTimetableExpiry(timetable)
    : null;

  for (const entry of timetable.entries) {
    if (entry.dayOfWeek === undefined) {
      throw new Error('Weekly timetable entries must include a day of week.');
    }

    const id = entryId(entry);
    const normalizedCourseUnit = entry.title.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
    const durationException = (timetable.durationExceptions || []).find(
      (item) =>
        item.courseUnit.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
        === normalizedCourseUnit
    );

    const occurrence = calculateNextTimetableOccurrence(
      {
        dayOfWeek: entry.dayOfWeek,
        startTime: entry.startTime,
        endTime: entry.endTime,
        durationMinutes: durationException?.durationMinutes ?? entry.durationMinutes,
      },
      timetable.timezone,
      now,
      timetable.lessonDurationMinutes
    );

    const key = occurrenceKey(
      timetableId,
      id,
      occurrence.localDateKey
    );

    // Reuse the existing upcoming Event for this entry where possible.
    const existingEvents = await Event.find({
      timetableId,
      timetableEntryId: entry._id,
      status: 'active',
      ...(classExpiry ? {} : { startAt: { $gt: now } }),
    }).sort({ startAt: 1 });

    let retainedEvents = existingEvents;
    if (classExpiry) {
      const beforeCutoff = [];
      for (const existingEvent of existingEvents) {
        if (
          calendarDateInTimezone(
            new Date(existingEvent.startAt),
            classExpiry.timezone,
          ) >= classExpiry.cutoffDate
        ) {
          await cancelEvent(existingEvent);
        } else if (new Date(existingEvent.startAt).getTime() > now.getTime()) {
          beforeCutoff.push(existingEvent);
        }
      }
      retainedEvents = beforeCutoff;

      // The cutoff is inclusive. Do not generate another class occurrence
      // on or after it, but retain any already-generated pre-cutoff session.
      if (
        calendarDateInTimezone(
          occurrence.startAt,
          classExpiry.timezone,
        ) >= classExpiry.cutoffDate
      ) {
        continue;
      }
    }

    const existing = retainedEvents[0] || null;

    // Retain one upcoming Event and cancel any duplicate upcoming records.
    for (const duplicate of retainedEvents.slice(1)) {
      await cancelEvent(duplicate);
    }

    const event = existing || new Event({
      timetableId,
      timetableEntryId: entry._id,
      createdBy: timetable.createdBy,
    });

    event.title = entry.title;
    event.scope = timetable.scope;
    event.institution = timetable.institution;
    event.institutionKey = timetable.institutionKey;
    event.courseUnit = timetable.courseUnit;
    event.courseUnitKey = timetable.courseUnitKey;
    event.timetableOccurrenceKey = key;
    event.host = entry.host?.trim() || creatorName;
    event.venue = entry.venue;
    event.startAt = occurrence.startAt;
    event.endAt = occurrence.endAt;
    event.timezone = timetable.timezone;
    event.reminderOffsets = [...timetable.reminderOffsets];
    event.status = 'active';

    await event.save();
    await scheduleEventReminders(event, { throwOnError: true });
  }

    await finishSync();
  } catch (error) {
    await Timetable.updateOne(
      { _id: timetable._id, eventSyncLeaseUntil: leaseUntil },
      { $unset: { eventSyncLeaseUntil: 1 } },
      { timestamps: false }
    );
    throw error;
  }
}
