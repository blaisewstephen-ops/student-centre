import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response } from 'express';

import { getAcademicCampaignNotification } from '../../src/controllers/notification.controller';
import { Notification } from '../../src/models/Notification';

const USER_ID = '507f1f77bcf86cd799439011';
const NOTIFICATION_ID = '507f1f77bcf86cd799439012';

function createHarness(
  params: Record<string, string> = {},
  userId: string | undefined = USER_ID
) {
  const state = {
    statusCode: 200,
    body: undefined as any,
  };

  const req = {
    user: userId ? { userId } : undefined,
    params: { notificationId: NOTIFICATION_ID, ...params },
  } as unknown as Request;

  const res = {
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      state.body = payload;
      return this;
    },
  } as unknown as Response;

  return { req, res, state };
}

test('campaign retrieval requires authentication', async (t) => {
  let queried = false;
  t.mock.method(Notification as any, 'findOne', async () => {
    queried = true;
    return null;
  });

  const h = createHarness({}, '');
  await getAcademicCampaignNotification(h.req, h.res);

  assert.equal(h.state.statusCode, 401);
  assert.equal(queried, false);
});

test('campaign retrieval rejects an invalid notification ID', async (t) => {
  let queried = false;
  t.mock.method(Notification as any, 'findOne', async () => {
    queried = true;
    return null;
  });

  const h = createHarness({ notificationId: 'not-an-object-id' });
  await getAcademicCampaignNotification(h.req, h.res);

  assert.equal(h.state.statusCode, 400);
  assert.equal(queried, false);
});

test('campaign lookup is restricted to the authenticated recipient and campaign metadata', async (t) => {
  let inspectedFilter: any;

  t.mock.method(Notification as any, 'findOne', async (filter: any) => {
    inspectedFilter = filter;
    return null;
  });

  const h = createHarness();
  await getAcademicCampaignNotification(h.req, h.res);

  assert.equal(h.state.statusCode, 404);
  assert.equal(inspectedFilter._id, NOTIFICATION_ID);
  assert.equal(inspectedFilter.recipient, USER_ID);
  assert.equal(inspectedFilter.type, 'academic_calendar');
  assert.deepEqual(inspectedFilter.academicCampaignType.$in, [
    'semester_completion',
    'semester_commencement',
  ]);
  assert.equal(inspectedFilter.academicPeriodKey.$exists, true);
});

test('campaign retrieval returns only campaign fields and preserves read status', async (t) => {
  t.mock.method(Notification as any, 'findOne', async () => ({
    academicCampaignType: 'semester_completion',
    academicYear: '2026/2027',
    semesterNumber: 1,
    yearOfStudy: 'Year 2',
    isFinalSemester: true,
    academicPeriodKey: '2026/2027-S1',
    content: 'Congratulations on completing the first semester.',
    isRead: false,
    createdAt: new Date('2026-12-14T00:00:00.000Z'),
    recipient: USER_ID,
    sender: 'unrelated-private-field',
  }));

  const h = createHarness();
  await getAcademicCampaignNotification(h.req, h.res);

  assert.equal(h.state.statusCode, 200);
  assert.deepEqual(h.state.body.campaign, {
    type: 'semester_completion',
    academicYear: '2026/2027',
    semesterNumber: 1,
    yearOfStudy: 'Year 2',
    isFinalSemester: true,
    academicPeriodKey: '2026/2027-S1',
    content: 'Congratulations on completing the first semester.',
    isRead: false,
    createdAt: new Date('2026-12-14T00:00:00.000Z'),
  });
  assert.equal('recipient' in h.state.body.campaign, false);
  assert.equal('sender' in h.state.body.campaign, false);
});

test('ordinary or incomplete notifications are not returned as campaigns', async (t) => {
  let inspectedFilter: any;

  t.mock.method(Notification as any, 'findOne', async (filter: any) => {
    inspectedFilter = filter;
    return null;
  });

  const h = createHarness();
  await getAcademicCampaignNotification(h.req, h.res);

  assert.equal(h.state.statusCode, 404);
  assert.equal(inspectedFilter.type, 'academic_calendar');
  assert.equal(inspectedFilter.yearOfStudy.$ne, '');
  assert.equal(inspectedFilter.academicPeriodKey.$ne, '');
});
