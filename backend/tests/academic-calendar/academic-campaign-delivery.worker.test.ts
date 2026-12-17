import assert from 'node:assert/strict';
import test from 'node:test';
import { AcademicCalendarDelivery } from '../../src/models/AcademicCalendarDelivery';
import { Notification } from '../../src/models/Notification';
import * as pushUtils from '../../src/utils/push';
import {
  buildAcademicCampaignContent,
  processOneDueAcademicCampaign,
} from '../../src/workers/academic-campaign-delivery.worker';

function delivery(overrides: Record<string, unknown> = {}) {
  return {
    taskType: 'semester_completion_campaign',
    semesterNumber: 1,
    academicYear: '2026/2027',
    yearOfStudy: 'Year 2',
    ...overrides,
  };
}

test('completion campaign uses semester ordinal and year of study', () => {
  const campaign = buildAcademicCampaignContent(delivery());

  assert.equal(campaign?.campaignType, 'semester_completion');
  assert.equal(campaign?.title, 'Semester Completed!');
  assert.equal(
    campaign?.content,
    'Congratulations on completing the first semester of the second year.',
  );
});

test('completion campaign handles Other with correct grammar', () => {
  const campaign = buildAcademicCampaignContent(delivery({
    yearOfStudy: 'Other',
  }));

  assert.equal(
    campaign?.content,
    'Congratulations on completing the first semester of your academic year.',
  );
});

test('completion campaign converts all supported year labels', () => {
  const expected = [
    'first year',
    'second year',
    'third year',
    'fourth year',
    'fifth year',
    'sixth year',
  ];

  expected.forEach((label, index) => {
    const campaign = buildAcademicCampaignContent(delivery({
      yearOfStudy: `Year ${index + 1}`,
    }));

    assert.ok(campaign?.content.includes(`the ${label}.`));
  });
});

test('commencement campaign uses academic year and semester ordinal', () => {
  const campaign = buildAcademicCampaignContent(delivery({
    taskType: 'semester_commencement_campaign',
    semesterNumber: 2,
  }));

  assert.equal(campaign?.campaignType, 'semester_commencement');
  assert.equal(campaign?.title, 'A New Semester Begins!');
  assert.equal(
    campaign?.content,
    'Welcome back! The second semester of the 2026/2027 academic year begins today.',
  );
});

test('campaign builder rejects unsupported semester numbers', () => {
  assert.equal(buildAcademicCampaignContent(delivery({
    semesterNumber: 5,
  })), null);
});

test('campaign builder rejects missing campaign metadata', () => {
  assert.equal(buildAcademicCampaignContent(delivery({
    academicYear: '',
  })), null);

  assert.equal(buildAcademicCampaignContent(delivery({
    yearOfStudy: ' ',
  })), null);
});

test('campaign builder rejects unknown task types', () => {
  assert.equal(buildAcademicCampaignContent(delivery({
    taskType: 'ordinary_reminder',
  })), null);
});


function dueDelivery(overrides: Record<string, unknown> = {}) {
  return {
    _id: 'delivery-test-id',
    recipient: { toString: () => 'student-test-id' },
    taskType: 'semester_completion_campaign',
    semesterNumber: 1,
    academicYear: '2026/2027',
    yearOfStudy: 'Year 2',
    dedupeKey: 'academic-campaign:student-test-id:semester_completion_campaign:2026/2027-S1',
    attempts: 1,
    ...overrides,
  };
}

test('delivery creates an in-app notification, sends routing data and marks sent', async (t) => {
  const delivery = dueDelivery({
    semesterNumber: 2,
    isFinalSemester: true,
    dedupeKey: 'academic-campaign:student-test-id:semester_completion_campaign:2026/2027-S2',
  });
  const notificationId = 'notification-test-id';
  const updates: any[] = [];
  let createdNotification: any;
  let pushArguments: any[] = [];

  t.mock.method(AcademicCalendarDelivery as any, 'findOneAndUpdate', async () => delivery);
  t.mock.method(AcademicCalendarDelivery as any, 'updateOne', async (filter: any, update: any) => {
    updates.push({ filter, update });
    return { modifiedCount: 1 };
  });
  t.mock.method(Notification as any, 'create', async (data: any) => {
    createdNotification = data;
    return { _id: { toString: () => notificationId } };
  });
  t.mock.method(pushUtils as any, 'sendExpoAcademicCalendarPushToUser', async (...args: any[]) => {
    pushArguments = args;
    return true;
  });

  assert.equal(await processOneDueAcademicCampaign(), true);

  assert.equal(createdNotification.recipient, delivery.recipient);
  assert.equal(createdNotification.type, 'academic_calendar');
  assert.equal(createdNotification.academicCampaignType, 'semester_completion');
  assert.equal(createdNotification.academicPeriodKey, '2026/2027-S2');
  assert.equal(createdNotification.isFinalSemester, true);
  assert.equal(createdNotification.isRead, undefined);

  assert.equal(pushArguments[0], 'student-test-id');
  assert.equal(pushArguments[1], createdNotification.content);
  assert.equal(pushArguments[2], 'Semester Completed!');
  assert.equal(pushArguments[3].notificationId, notificationId);
  assert.equal(pushArguments[3].academicPeriodKey, '2026/2027-S2');
  assert.equal(pushArguments[3].academicCampaign, 'true');

  assert.ok(updates.some((item) => item.update.$set?.status === 'sent'));
  assert.ok(updates.some((item) => item.update.$set?.pushOutcome === 'accepted'));
  assert.ok(updates.every((item) => item.filter.leaseUntil instanceof Date));
});

test('duplicate notification creation recovers the matching notification and continues push', async (t) => {
  const delivery = dueDelivery();
  const notificationId = 'existing-notification-id';
  let recoveryFilter: any;
  let pushCount = 0;

  t.mock.method(AcademicCalendarDelivery as any, 'findOneAndUpdate', async () => delivery);
  t.mock.method(AcademicCalendarDelivery as any, 'updateOne', async () => ({
    modifiedCount: 1,
  }));
  t.mock.method(Notification as any, 'create', async () => {
    const error: any = new Error('Duplicate key');
    error.code = 11000;
    throw error;
  });
  t.mock.method(Notification as any, 'findOne', async (filter: any) => {
    recoveryFilter = filter;
    return { _id: { toString: () => notificationId } };
  });
  t.mock.method(pushUtils as any, 'sendExpoAcademicCalendarPushToUser', async (_recipient: string, _body: string, _title: string, data: any) => {
    pushCount += 1;
    assert.equal(data.notificationId, notificationId);
    return true;
  });

  assert.equal(await processOneDueAcademicCampaign(), true);
  assert.equal(recoveryFilter.recipient, delivery.recipient);
  assert.equal(recoveryFilter.academicYear, delivery.academicYear);
  assert.equal(recoveryFilter.semesterNumber, delivery.semesterNumber);
  assert.equal(recoveryFilter.yearOfStudy, delivery.yearOfStudy);
  assert.equal(recoveryFilter.academicPeriodKey, '2026/2027-S1');
  assert.equal(pushCount, 1);
});

test('existing notification ID skips notification creation', async (t) => {
  const notificationId = 'already-created-notification';
  const delivery = dueDelivery({
    notificationId: { toString: () => notificationId },
  });
  let createCount = 0;
  let pushCount = 0;

  t.mock.method(AcademicCalendarDelivery as any, 'findOneAndUpdate', async () => delivery);
  t.mock.method(AcademicCalendarDelivery as any, 'updateOne', async () => ({
    modifiedCount: 1,
  }));
  t.mock.method(Notification as any, 'create', async () => {
    createCount += 1;
    throw new Error('Notification must not be recreated');
  });
  t.mock.method(pushUtils as any, 'sendExpoAcademicCalendarPushToUser', async () => {
    pushCount += 1;
    return true;
  });

  assert.equal(await processOneDueAcademicCampaign(), true);
  assert.equal(createCount, 0);
  assert.equal(pushCount, 1);
});

test('no push tokens records the outcome and completes the in-app delivery', async (t) => {
  const delivery = dueDelivery();
  const updates: any[] = [];

  t.mock.method(AcademicCalendarDelivery as any, 'findOneAndUpdate', async () => delivery);
  t.mock.method(AcademicCalendarDelivery as any, 'updateOne', async (_filter: any, update: any) => {
    updates.push(update);
    return { modifiedCount: 1 };
  });
  t.mock.method(Notification as any, 'create', async () => ({
    _id: { toString: () => 'notification-no-token-test' },
  }));
  t.mock.method(pushUtils as any, 'sendExpoAcademicCalendarPushToUser', async () => false);

  assert.equal(await processOneDueAcademicCampaign(), true);
  assert.ok(updates.some((update) => update.$set?.pushOutcome === 'no_tokens'));
  assert.ok(updates.some((update) => update.$set?.status === 'sent'));
});


test('push failure retries with the existing notification', async (t) => {
  const delivery: any = dueDelivery();
  const notificationId = 'retry-notification-id';
  const updates: any[] = [];
  let createCount = 0;
  let pushCount = 0;

  t.mock.method(AcademicCalendarDelivery as any, 'findOneAndUpdate', async () => delivery);
  t.mock.method(AcademicCalendarDelivery as any, 'updateOne', async (_filter: any, update: any) => {
    updates.push(update);

    if (update.$set?.notificationId) {
      delivery.notificationId = {
        toString: () => notificationId,
      };
    }

    return { modifiedCount: 1 };
  });
  t.mock.method(Notification as any, 'create', async () => {
    createCount += 1;
    return { _id: { toString: () => notificationId } };
  });
  t.mock.method(pushUtils as any, 'sendExpoAcademicCalendarPushToUser', async () => {
    pushCount += 1;
    if (pushCount === 1) throw new Error('Temporary push failure');
    return true;
  });
  t.mock.method(console, 'error', () => {});

  assert.equal(await processOneDueAcademicCampaign(), true);
  assert.ok(updates.some((update) => update.$set?.status === 'pending'));
  assert.ok(updates.some((update) => update.$set?.lastError === 'Temporary push failure'));

  assert.equal(await processOneDueAcademicCampaign(), true);
  assert.equal(createCount, 1);
  assert.equal(pushCount, 2);
  assert.ok(updates.some((update) => update.$set?.status === 'sent'));
});

test('completed push is not sent again when delivery is reclaimed', async (t) => {
  const delivery = dueDelivery({
    notificationId: { toString: () => 'completed-push-notification' },
    pushCompletedAt: new Date('2026-12-14T08:00:00.000Z'),
  });
  const updates: any[] = [];
  let pushCount = 0;
  let createCount = 0;

  t.mock.method(AcademicCalendarDelivery as any, 'findOneAndUpdate', async () => delivery);
  t.mock.method(AcademicCalendarDelivery as any, 'updateOne', async (_filter: any, update: any) => {
    updates.push(update);
    return { modifiedCount: 1 };
  });
  t.mock.method(Notification as any, 'create', async () => {
    createCount += 1;
    return {};
  });
  t.mock.method(pushUtils as any, 'sendExpoAcademicCalendarPushToUser', async () => {
    pushCount += 1;
    return true;
  });

  assert.equal(await processOneDueAcademicCampaign(), true);
  assert.equal(createCount, 0);
  assert.equal(pushCount, 0);
  assert.ok(updates.some((update) => update.$set?.status === 'sent'));
});
