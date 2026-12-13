import assert from 'node:assert/strict';
import test from 'node:test';

import { ReminderDelivery } from '../../src/models/ReminderDelivery';
import { scheduleEventReminders } from '../../src/services/event-reminder-scheduler';

function makeEvent() {
  return {
    _id: 'event-reminder-test',
    startAt: new Date(Date.now() + 60 * 60 * 1000),
    status: 'active',
    reminderOffsets: [15],
    createdBy: 'creator-1',
    scope: 'unit',
  } as any;
}

test('conventional Event scheduling logs and swallows scheduler errors by default', async (t) => {
  const expectedError = new Error('Reminder storage unavailable');

  t.mock.method(ReminderDelivery as any, 'deleteMany', async () => {
    throw expectedError;
  });

  const logged: any[] = [];
  t.mock.method(console, 'error', (...args: any[]) => {
    logged.push(args);
  });

  await assert.doesNotReject(
    scheduleEventReminders(makeEvent()),
  );

  assert.equal(logged.length, 1);
  assert.match(String(logged[0][0]), /Could not schedule reminders/);
  assert.equal(logged[0][1], expectedError);
});

test('strict timetable scheduling propagates scheduler errors for recovery', async (t) => {
  const expectedError = new Error('Reminder storage unavailable');

  t.mock.method(ReminderDelivery as any, 'deleteMany', async () => {
    throw expectedError;
  });

  t.mock.method(console, 'error', () => {});

  await assert.rejects(
    scheduleEventReminders(makeEvent(), { throwOnError: true }),
    (error: Error) => error === expectedError,
  );
});
