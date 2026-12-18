import assert from 'node:assert/strict';
import test from 'node:test';

import { Event } from '../../src/models/Event';
import { Notification } from '../../src/models/Notification';
import { ReminderDelivery } from '../../src/models/ReminderDelivery';
import * as Push from '../../src/utils/push';
import { processOneDueReminder } from '../../src/workers/event-reminder.worker';

function createReminderFixture(id: string, offsetMinutes = 15) {
  const startAt = new Date(Date.now() + 60 * 60 * 1000);
  const delivery: any = {
    _id: `delivery-${id}`,
    sourceId: `event-${id}`,
    recipient: `recipient-${id}`,
    occurrenceKey: startAt.toISOString(),
    offsetMinutes,
    attempts: 1,
  };
  const event: any = {
    _id: `event-${id}`,
    title: 'Mathematics lesson',
    thumbnailUrl: '',
    status: 'active',
    startAt,
    endAt: new Date(startAt.getTime() + 3 * 60 * 60 * 1000),
    reminderOffsets: [offsetMinutes],
  };
  return { delivery, event };
}

test('due Event reminder creates notification, attempts push and marks delivery sent', async (t) => {
  const { delivery, event } = createReminderFixture('1');
  const pushes: any[][] = [];
  const notifications: any[] = [];
  const updates: any[] = [];

  t.mock.method(ReminderDelivery as any, 'findOneAndUpdate', async (...args: any[]) => {
    delivery.leaseUntil = args[1].$set.leaseUntil;
    return delivery;
  });
  t.mock.method(Event as any, 'findById', async () => event);
  t.mock.method(Notification as any, 'create', async (data: any) => {
    notifications.push(data);
    return data;
  });
  t.mock.method(Push as any, 'sendExpoEventReminderPushToUser', async (...args: any[]) => {
    pushes.push(args);
    return true;
  });
  t.mock.method(ReminderDelivery as any, 'updateOne', async (...args: any[]) => {
    updates.push(args);
    return { modifiedCount: 1 };
  });

  const processed = await processOneDueReminder();

  assert.equal(processed, true);
  assert.ok(delivery.leaseUntil instanceof Date);
  assert.ok(
    updates.every(([filter]) =>
      filter.leaseUntil?.getTime() === delivery.leaseUntil.getTime()
    ),
    'every reminder update must match the exact claimed lease'
  );
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].recipient, 'recipient-1');
  assert.equal(notifications[0].eventAction, 'reminder');
  assert.deepEqual(pushes, [[
    'recipient-1',
    'event-1',
    'Your event "Mathematics lesson" starts in 15 minutes.',
  ]]);

  assert.ok(
    updates.some(([, update]) => update.$set?.pushOutcome === 'accepted'),
    'accepted push outcome should be persisted'
  );
  assert.ok(
    updates.some(([, update]) => update.$set?.status === 'sent'),
    'delivery should be marked sent'
  );
});

test('duplicate in-app reminder still attempts an unfinished device push', async (t) => {
  const { delivery, event } = createReminderFixture('2', 5);
  let pushCount = 0;

  t.mock.method(ReminderDelivery as any, 'findOneAndUpdate', async (...args: any[]) => {
    delivery.leaseUntil = args[1].$set.leaseUntil;
    return delivery;
  });
  t.mock.method(Event as any, 'findById', async () => event);
  t.mock.method(Notification as any, 'create', async () => {
    const error: any = new Error('Duplicate notification');
    error.code = 11000;
    throw error;
  });
  t.mock.method(Push as any, 'sendExpoEventReminderPushToUser', async () => {
    pushCount += 1;
    return true;
  });
  t.mock.method(ReminderDelivery as any, 'updateOne', async () => ({
    modifiedCount: 1,
  }));

  const processed = await processOneDueReminder();

  assert.equal(processed, true);
  assert.equal(pushCount, 1);
});

test('failed reminder push remains retryable and records the push error', async (t) => {
  const { delivery, event } = createReminderFixture('3');
  const updates: any[] = [];

  t.mock.method(ReminderDelivery as any, 'findOneAndUpdate', async (...args: any[]) => {
    delivery.leaseUntil = args[1].$set.leaseUntil;
    return delivery;
  });
  t.mock.method(Event as any, 'findById', async () => event);
  t.mock.method(Notification as any, 'create', async () => {
    const error: any = new Error('Duplicate notification');
    error.code = 11000;
    throw error;
  });
  t.mock.method(Push as any, 'sendExpoEventReminderPushToUser', async () => {
    throw new Error('Expo connection failed');
  });
  t.mock.method(ReminderDelivery as any, 'updateOne', async (...args: any[]) => {
    updates.push(args);
    return { modifiedCount: 1 };
  });

  const processed = await processOneDueReminder();

  assert.equal(processed, true);
  assert.ok(
    updates.some(([, update]) => update.$set?.pushLastError === 'Expo connection failed')
  );
  assert.ok(updates.some(([, update]) => update.$set?.status === 'pending'));
  assert.equal(
    updates.some(([, update]) => update.$set?.status === 'sent'),
    false
  );
});

test('completed reminder push is not sent again on a worker retry', async (t) => {
  const { delivery, event } = createReminderFixture('4');
  delivery.pushCompletedAt = new Date();
  delivery.pushOutcome = 'accepted';
  let pushCount = 0;

  t.mock.method(ReminderDelivery as any, 'findOneAndUpdate', async (...args: any[]) => {
    delivery.leaseUntil = args[1].$set.leaseUntil;
    return delivery;
  });
  t.mock.method(Event as any, 'findById', async () => event);
  t.mock.method(Notification as any, 'create', async () => {
    const error: any = new Error('Duplicate notification');
    error.code = 11000;
    throw error;
  });
  t.mock.method(Push as any, 'sendExpoEventReminderPushToUser', async () => {
    pushCount += 1;
    return true;
  });
  t.mock.method(ReminderDelivery as any, 'updateOne', async () => ({
    modifiedCount: 1,
  }));

  const processed = await processOneDueReminder();

  assert.equal(processed, true);
  assert.equal(pushCount, 0);
});
