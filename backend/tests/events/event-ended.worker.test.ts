import assert from 'node:assert/strict';
import test from 'node:test';

import { AcademicProfile } from '../../src/models/AcademicProfile';
import { Event } from '../../src/models/Event';
import { Timetable } from '../../src/models/Timetable';
import * as TimetableEventSync from '../../src/services/timetable-event-sync';
import { EventAttendee } from '../../src/models/EventAttendee';
import { Notification } from '../../src/models/Notification';
import * as Push from '../../src/utils/push';
import {
  processDueEndedEvents,
  processPendingEndedPushes,
} from '../../src/workers/event-reminder.worker';

function makeEvent(scope: 'personal' | 'unit' = 'personal') {
  return {
    _id: 'event-123',
    createdBy: 'creator-1',
    title: 'Study meeting',
    thumbnailUrl: '',
    scope,
    institution: 'Kaimosi Friends University',
    courseUnit: 'Software Engineering',
    startAt: new Date('2026-11-23T08:00:00Z'),
    endAt: new Date('2026-11-23T10:00:00Z'),
  };
}

function mockEventQuery(t: any, events: any[]) {
  let filter: any;

  t.mock.method(Event as any, 'find', (query: any) => {
    filter = query;

    return {
      sort() {
        return this;
      },
      limit: async () => events,
    };
  });

  return () => filter;
}

function mockEventUpdate(t: any) {
  const updates: any[] = [];

  t.mock.method(Event as any, 'updateOne', async (...args: any[]) => {
    updates.push(args);
    return { modifiedCount: 1 };
  });

  return updates;
}

function mockPush(t: any) {
  const pushes: any[] = [];

  t.mock.method(
    Push as any,
    'sendExpoEventEndedPushToUser',
    async (...args: any[]) => {
      pushes.push(args);
    },
  );

  return pushes;
}

test('personal event notifies its creator and visible attendees', async (t) => {
  const event = makeEvent('personal');
  const getFilter = mockEventQuery(t, [event]);
  const updates = mockEventUpdate(t);
  const pushes = mockPush(t);
  const notifications: any[] = [];

  let attendeeFilter: any;

  t.mock.method(EventAttendee as any, 'find', (filter: any) => {
    attendeeFilter = filter;

    return {
      select() {
        return this;
      },
      lean: async () => [
        { user: 'attendee-1' },
        { user: 'attendee-2' },
      ],
    };
  });

  t.mock.method(Notification as any, 'create', async (data: any) => {
    notifications.push(data);
    return data;
  });

  await processDueEndedEvents();

  assert.equal(getFilter().status, 'active');
  assert.ok(getFilter().endAt.$lte instanceof Date);
  assert.deepEqual(attendeeFilter, {
    event: event._id,
    hiddenAt: null,
  });

  assert.deepEqual(
    notifications.map((item) => item.recipient).sort(),
    ['attendee-1', 'attendee-2', 'creator-1'],
  );

  assert.ok(notifications.every((item) => item.eventAction === 'ended'));
  assert.ok(notifications.every((item) => item.dedupeKey.startsWith('event-ended:')));
  assert.ok(notifications.every((item) => item.endedPushStatus === 'pending'));
  assert.equal(pushes.length, 0);
  assert.equal(updates.length, 1);
});

test('unit event notifies only profiles enrolled in its course unit and its creator', async (t) => {
  const event = makeEvent('unit');
  const getFilter = mockEventQuery(t, [event]);
  const updates = mockEventUpdate(t);
  const pushes = mockPush(t);
  const notifications: any[] = [];

  let profileFilter: any;

  t.mock.method(AcademicProfile as any, 'find', (filter: any) => {
    profileFilter = filter;

    return {
      select() {
        return this;
      },
      lean: async () => [
        {
          user: 'matching-student',
          mainUnits: ['  SOFTWARE   ENGINEERING '],
          commonUnits: [],
          otherUnits: [],
        },
        {
          user: 'unrelated-student',
          mainUnits: ['Database Systems'],
          commonUnits: [],
          otherUnits: [],
        },
      ],
    };
  });

  t.mock.method(Notification as any, 'create', async (data: any) => {
    notifications.push(data);
    return data;
  });

  await processDueEndedEvents();

  assert.equal(
    profileFilter.institution.$regex,
    '^Kaimosi Friends University$',
  );
  assert.equal(profileFilter.institution.$options, 'i');

  assert.deepEqual(
    notifications.map((item) => item.recipient).sort(),
    ['creator-1', 'matching-student'],
  );

  assert.ok(notifications.every((item) => item.endedPushStatus === 'pending'));
  assert.equal(pushes.length, 0);
  assert.equal(updates.length, 1);
});

test('duplicate ended notifications are not recreated or pushed in the event scan', async (t) => {
  const event = makeEvent('personal');
  mockEventQuery(t, [event]);
  mockEventUpdate(t);

  const pushes = mockPush(t);
  const attemptedRecipients: string[] = [];

  t.mock.method(EventAttendee as any, 'find', () => ({
    select() {
      return this;
    },
    lean: async () => [{ user: 'attendee-1' }],
  }));

  t.mock.method(Notification as any, 'create', async (data: any) => {
    attemptedRecipients.push(data.recipient);

    if (data.recipient === 'creator-1') {
      const error: any = new Error('Duplicate notification');
      error.code = 11000;
      throw error;
    }

    return data;
  });

  await processDueEndedEvents();

  assert.deepEqual(attemptedRecipients.sort(), ['attendee-1', 'creator-1']);
  assert.equal(pushes.length, 0);
});

test('events not yet due are excluded by the ended-event query', async (t) => {
  const getFilter = mockEventQuery(t, []);
  const updates = mockEventUpdate(t);
  const pushes = mockPush(t);

  t.mock.method(Notification as any, 'create', async () => {
    assert.fail('No notification should be created when no event is due.');
  });

  await processDueEndedEvents();

  const filter = getFilter();

  assert.equal(filter.status, 'active');
  assert.ok(filter.endAt.$lte instanceof Date);
  assert.equal(filter.endedNotifiedAt.$exists, false);
  assert.equal(updates.length, 0);
  assert.equal(pushes.length, 0);
});


test('ended timetable event creates the next occurrence when its timetable and entry remain active', async (t) => {
  const event: any = {
    ...makeEvent('personal'),
    timetableId: 'timetable-1',
    timetableEntryId: 'entry-1',
    timetableOccurrenceKey: 'timetable-1:entry-1:2026-11-23',
  };
  const timetable: any = {
    _id: 'timetable-1',
    isArchived: false,
    entries: [{ _id: 'entry-1' }],
  };

  mockEventQuery(t, [event]);
  const updates = mockEventUpdate(t);
  mockPush(t);

  t.mock.method(EventAttendee as any, 'find', () => ({
    select() { return this; },
    lean: async () => [],
  }));
  t.mock.method(Notification as any, 'create', async (data: any) => data);
  t.mock.method(Timetable as any, 'findById', async () => timetable);

  const synchronized: any[] = [];
  t.mock.method(
    TimetableEventSync as any,
    'synchronizeTimetableEvents',
    async (value: any) => { synchronized.push(value); },
  );

  await processDueEndedEvents();

  assert.deepEqual(synchronized, [timetable]);
  assert.equal(updates.length, 1);
});

test('ended timetable event does not recur when its timetable is archived or its entry was removed', async (t) => {
  for (const timetable of [
    { _id: 'timetable-1', isArchived: true, entries: [{ _id: 'entry-1' }] },
    { _id: 'timetable-1', isArchived: false, entries: [{ _id: 'different-entry' }] },
  ]) {
    const event: any = {
      ...makeEvent('personal'),
      timetableId: 'timetable-1',
      timetableEntryId: 'entry-1',
      timetableOccurrenceKey: 'timetable-1:entry-1:2026-11-23',
    };

    mockEventQuery(t, [event]);
    mockEventUpdate(t);
    mockPush(t);

    t.mock.method(EventAttendee as any, 'find', () => ({
      select() { return this; },
      lean: async () => [],
    }));
    t.mock.method(Notification as any, 'create', async (data: any) => data);
    t.mock.method(Timetable as any, 'findById', async () => timetable);

    let syncCalled = false;
    t.mock.method(
      TimetableEventSync as any,
      'synchronizeTimetableEvents',
      async () => { syncCalled = true; },
    );

    await processDueEndedEvents();
    assert.equal(syncCalled, false);
  }
});

test('ended exam event synchronizes its active timetable after expiring the old occurrence', async (t) => {
  const event: any = {
    ...makeEvent('personal'),
    timetableId: 'exam-timetable-1',
    timetableEntryId: 'exam-entry-1',
    timetableOccurrenceKey: 'exam-timetable-1:exam-entry-1:2026-11-23',
  };

  const timetable: any = {
    _id: 'exam-timetable-1',
    kind: 'exam',
    isArchived: false,
    entries: [{ _id: 'exam-entry-1', examDate: '2026-11-24' }],
  };

  mockEventQuery(t, [event]);
  const operations: string[] = [];

  t.mock.method(Event as any, 'updateOne', async () => {
    operations.push('expire');
    event.status = 'expired';
    return { modifiedCount: 1 };
  });

  mockPush(t);

  t.mock.method(EventAttendee as any, 'find', () => ({
    select() { return this; },
    lean: async () => [],
  }));
  t.mock.method(Notification as any, 'create', async (data: any) => data);
  t.mock.method(Timetable as any, 'findById', async () => timetable);

  t.mock.method(
    TimetableEventSync as any,
    'synchronizeTimetableEvents',
    async (value: any) => {
      assert.equal(event.status, 'expired');
      assert.equal(value, timetable);
      operations.push('synchronize');
    },
  );

  await processDueEndedEvents();

  assert.deepEqual(operations, ['expire', 'synchronize']);
});

test('manual ended events do not load or synchronize a timetable', async (t) => {
  const event = makeEvent('personal');
  mockEventQuery(t, [event]);
  mockEventUpdate(t);
  mockPush(t);

  t.mock.method(EventAttendee as any, 'find', () => ({
    select() { return this; },
    lean: async () => [],
  }));
  t.mock.method(Notification as any, 'create', async (data: any) => data);

  t.mock.method(Timetable as any, 'findById', async () => {
    assert.fail('Manual Events must not load a timetable.');
  });
  t.mock.method(
    TimetableEventSync as any,
    'synchronizeTimetableEvents',
    async () => assert.fail('Manual Events must not synchronize a timetable.'),
  );

  await processDueEndedEvents();
});


function mockEndedPushProcessor(
  t: any,
  notifications: any[],
  pushResult: () => Promise<boolean> = async () => true,
) {
  const queue = [...notifications];
  const claims: any[] = [];
  const updates: any[] = [];
  const pushes: any[] = [];

  t.mock.method(Notification as any, 'findOneAndUpdate', async (...args: any[]) => {
    claims.push(args);
    const notification = queue.shift();
    if (!notification) return null;

    notification.endedPushLeaseUntil = args[1].$set.endedPushLeaseUntil;
    notification.endedPushAttempts =
      Number(notification.endedPushAttempts || 0) + 1;
    return notification;
  });

  t.mock.method(Notification as any, 'updateOne', async (...args: any[]) => {
    updates.push(args);
    return { modifiedCount: 1 };
  });

  t.mock.method(Push as any, 'sendExpoEventEndedPushToUser', async (...args: any[]) => {
    pushes.push(args);
    return pushResult();
  });

  return { claims, updates, pushes };
}

function makeEndedNotification(overrides: any = {}) {
  return {
    _id: 'notification-1',
    recipient: 'recipient-1',
    eventId: 'event-123',
    eventTitle: 'Final examination',
    eventAction: 'ended',
    endedPushStatus: 'pending',
    endedPushAttempts: 0,
    ...overrides,
  };
}

test('pending ended-event push is claimed and marked sent after Expo acceptance', async (t) => {
  const notification = makeEndedNotification();
  const { claims, updates, pushes } = mockEndedPushProcessor(t, [notification]);

  await processPendingEndedPushes();

  assert.equal(claims.length, 2);
  assert.equal(claims[0][0].eventAction, 'ended');
  assert.deepEqual(pushes, [[
    'recipient-1',
    'event-123',
    'Final examination',
  ]]);
  assert.equal(updates.length, 1);
  assert.ok(
    updates.every(([filter]) =>
      filter.endedPushLeaseUntil?.getTime() ===
      notification.endedPushLeaseUntil.getTime()
    ),
    'ended-push updates must match the exact claimed lease'
  );
  assert.equal(updates[0][1].$set.endedPushStatus, 'sent');
  assert.ok(updates[0][1].$unset.endedPushLeaseUntil);
});

test('failed ended-event push remains pending with a retry time', async (t) => {
  const notification = makeEndedNotification();
  const { updates, pushes } = mockEndedPushProcessor(
    t,
    [notification],
    async () => { throw new Error('Expo connection failed'); },
  );

  await processPendingEndedPushes();

  assert.equal(pushes.length, 1);
  assert.equal(updates.length, 1);
  assert.equal(updates[0][1].$set.endedPushStatus, 'pending');
  assert.equal(updates[0][1].$set.endedPushLastError, 'Expo connection failed');
  assert.ok(updates[0][1].$set.endedPushNextAttemptAt instanceof Date);
  assert.ok(updates[0][1].$unset.endedPushLeaseUntil);
});

test('ended-event push with no registered device tokens is marked separately', async (t) => {
  const notification = makeEndedNotification();
  const { updates, pushes } = mockEndedPushProcessor(
    t,
    [notification],
    async () => false,
  );

  await processPendingEndedPushes();

  assert.equal(pushes.length, 1);
  assert.equal(updates[0][1].$set.endedPushStatus, 'no_tokens');
  assert.ok(updates[0][1].$unset.endedPushNextAttemptAt);
});

test('interrupted fifth ended-push attempt is failed without a sixth send', async (t) => {
  const notification = makeEndedNotification({
    endedPushStatus: 'processing',
    endedPushAttempts: 5,
    endedPushLeaseUntil: new Date(Date.now() - 1000),
  });
  const { updates, pushes } = mockEndedPushProcessor(t, [notification]);

  await processPendingEndedPushes();

  assert.equal(pushes.length, 0);
  assert.equal(updates.length, 1);
  assert.equal(updates[0][1].$set.endedPushStatus, 'failed');
  assert.equal(
    updates[0][1].$set.endedPushLastError,
    'Push retry limit reached after an interrupted attempt.',
  );
});
