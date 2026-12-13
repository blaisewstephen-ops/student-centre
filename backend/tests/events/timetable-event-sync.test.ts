import assert from 'node:assert/strict';
import test from 'node:test';

import { Event } from '../../src/models/Event';
import { Timetable } from '../../src/models/Timetable';
import { User } from '../../src/models/User';
import { synchronizeTimetableEvents } from '../../src/services/timetable-event-sync';
import * as Scheduler from '../../src/services/event-reminder-scheduler';
import { cancelUpcomingTimetableEvents } from '../../src/services/timetable-event-sync';

function makeEvent(status: string, occurrenceKey?: string) {
  let saveCount = 0;

  const event = {
    status,
    timetableOccurrenceKey: occurrenceKey,
    save: async () => {
      saveCount += 1;
    },
  };

  return {
    event,
    getSaveCount: () => saveCount,
  };
}

test('cancelling an active timetable Event releases its key and updates reminders', async (t) => {
  const { event, getSaveCount } = makeEvent(
    'active',
    'timetable-1:entry-1:2026-12-07',
  );

  const scheduled: unknown[] = [];
  const queries: any[] = [];

  t.mock.method(Event as any, 'find', async (filter: any) => {
    queries.push(filter);
    return filter.status === 'active' ? [event] : [];
  });

  t.mock.method(
    Scheduler as any,
    'scheduleEventReminders',
    async (item: unknown) => {
      scheduled.push(item);
    },
  );

  await cancelUpcomingTimetableEvents('timetable-1');

  assert.ok(queries.some((query) =>
    query.status === 'cancelled' &&
    query.timetableOccurrenceKey.$type === 'string'
  ));
  assert.equal(event.status, 'cancelled');
  assert.equal(event.timetableOccurrenceKey, undefined);
  assert.equal(getSaveCount(), 1);
  assert.deepEqual(scheduled, [event]);
});

test('cleans pending reminders and releases keys on already-cancelled legacy Events', async (t) => {
  const { event, getSaveCount } = makeEvent(
    'cancelled',
    'timetable-1:entry-1:2026-12-07',
  );

  const scheduled: unknown[] = [];
  const options: unknown[] = [];
  const queries: any[] = [];

  t.mock.method(Event as any, 'find', async (filter: any) => {
    queries.push(filter);
    return filter.status === 'cancelled' ? [event] : [];
  });

  t.mock.method(
    Scheduler as any,
    'scheduleEventReminders',
    async (item: unknown, schedulerOptions: unknown) => {
      scheduled.push(item);
      options.push(schedulerOptions);
    },
  );

  await cancelUpcomingTimetableEvents('timetable-1');

  assert.ok(queries.some((query) =>
    query.status === 'cancelled' &&
    query.timetableOccurrenceKey.$type === 'string'
  ));
  assert.equal(event.status, 'cancelled');
  assert.equal(event.timetableOccurrenceKey, undefined);
  assert.equal(getSaveCount(), 1);
  assert.deepEqual(scheduled, [event]);
  assert.deepEqual(options, [{ throwOnError: true }]);
});


test('does not persist cancellation when reminder cleanup fails', async (t) => {
  const { event, getSaveCount } = makeEvent(
    'active',
    'timetable-1:entry-1:2026-12-07',
  );

  const expectedError = new Error('Reminder storage unavailable');

  t.mock.method(Event as any, 'find', async (filter: any) => {
    return filter.status === 'active' ? [event] : [];
  });

  t.mock.method(
    Scheduler as any,
    'scheduleEventReminders',
    async (item: any, options: any) => {
      assert.equal(item.status, 'cancelled');
      assert.deepEqual(options, { throwOnError: true });
      throw expectedError;
    },
  );

  await assert.rejects(
    cancelUpcomingTimetableEvents('timetable-1'),
    (error: Error) => error === expectedError,
  );

  // The database save has not occurred, and the occurrence key remains
  // available for a later recovery attempt.
  assert.equal(getSaveCount(), 0);
  assert.equal(event.timetableOccurrenceKey, 'timetable-1:entry-1:2026-12-07');
});


function makeExamSyncFixture() {
  const timetableId = 'exam-sync-timetable';
  const entryId = 'exam-sync-entry';
  const updatedAt = new Date('2026-12-12T10:00:00.000Z');

  const entry = {
    _id: entryId,
    title: '  Applied   Mathematics ',
    examDate: '2099-01-15',
    startTime: '09:00',
    durationMinutes: 90,
    venue: 'Room 1',
  };

  const timetable: any = {
    _id: { toString: () => timetableId },
    updatedAt,
    createdBy: 'exam-sync-creator',
    isArchived: false,
    kind: 'exam',
    entries: [entry],
    durationExceptions: [
      { courseUnit: 'applied mathematics', durationMinutes: 45 },
    ],
    lessonDurationMinutes: 180,
    timezone: 'Africa/Nairobi',
    reminderOffsets: [15],
    scope: 'personal',
  };

  const event: any = {
    _id: 'exam-sync-event',
    status: 'active',
    timetableId,
    timetableEntryId: entryId,
    startAt: new Date('2099-01-15T06:00:00.000Z'),
    endAt: new Date('2099-01-15T07:30:00.000Z'),
    timetableOccurrenceKey: undefined,
    save: async () => {},
  };

  return { timetable, event, entryId, timetableId };
}

function mockExamSyncModels(
  t: any,
  timetable: any,
  activeEvents: any[],
  matchingOccurrence: any
) {
  const savedUpdates: any[] = [];

  t.mock.method(Timetable as any, 'findOneAndUpdate', async () => timetable);
  t.mock.method(Timetable as any, 'updateOne', async (...args: any[]) => {
    savedUpdates.push(args);
    return { matchedCount: 1, modifiedCount: 1 };
  });

  t.mock.method(User as any, 'findById', () => ({
    select() {
      return {
        lean: async () => ({ displayName: 'Test Creator' }),
      };
    },
  }));

  t.mock.method(Event as any, 'find', (filter: any) => {
    if (filter.status === 'cancelled') return Promise.resolve([]);
    if (filter.status === 'active' && filter.timetableEntryId === timetable.entries[0]._id) {
      return {
        sort: async () => activeEvents,
      };
    }
    return Promise.resolve([]);
  });

  t.mock.method(Event as any, 'findOne', async () => matchingOccurrence);

  return savedUpdates;
}

test('exam sync applies normalized duration exception before entry and general durations', async (t) => {
  const { timetable, event } = makeExamSyncFixture();
  const saved: any[] = [];
  event.save = async () => { saved.push({ ...event }); };

  mockExamSyncModels(t, timetable, [event], null);

  t.mock.method(
    Scheduler as any,
    'scheduleEventReminders',
    async () => {},
  );

  await synchronizeTimetableEvents(timetable);

  assert.equal(saved.length, 1);
  assert.equal(
    event.endAt.getTime() - event.startAt.getTime(),
    45 * 60 * 1000,
  );
  assert.equal(event.timetableOccurrenceKey, 'exam-sync-timetable:exam-sync-entry:2099-01-15');
});

test('exam sync cancels stale active Events when the matching occurrence is expired', async (t) => {
  const { timetable, event } = makeExamSyncFixture();
  event.timetableOccurrenceKey = 'old-active-occurrence';

  let eventSaveCount = 0;
  event.save = async () => { eventSaveCount += 1; };

  const expiredOccurrence = {
    status: 'expired',
    timetableOccurrenceKey: 'exam-sync-timetable:exam-sync-entry:2099-01-15',
  };

  mockExamSyncModels(t, timetable, [event], expiredOccurrence);

  const scheduled: any[] = [];
  t.mock.method(
    Scheduler as any,
    'scheduleEventReminders',
    async (item: any, options: any) => {
      scheduled.push({ item, options });
    },
  );

  await synchronizeTimetableEvents(timetable);

  assert.equal(event.status, 'cancelled');
  assert.equal(event.timetableOccurrenceKey, undefined);
  assert.equal(eventSaveCount, 1);
  assert.equal(scheduled.length, 1);
  assert.deepEqual(scheduled[0].options, { throwOnError: true });
});
