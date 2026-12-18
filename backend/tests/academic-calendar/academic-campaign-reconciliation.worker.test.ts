import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { AcademicCalendar } from '../../src/models/AcademicCalendar';
import { AcademicCalendarDelivery } from '../../src/models/AcademicCalendarDelivery';
import { WorkerOwnership } from '../../src/models/WorkerOwnership';
import {
  parseCampaignHistoryEntry,
  reconcileAcademicCalendarHistory,
} from '../../src/workers/academic-campaign-reconciliation.worker';

const archivedAt = new Date('2026-12-14T08:30:00.000Z');


const testOwnershipRecord = {
  workerName: 'academic-campaign-reconciliation',
  ownerType: 'node' as const,
  ownerId: 'academic-campaign-test-owner',
  generation: 1,
  leaseUntil: new Date(Date.now() + 90_000),
  lastHeartbeatAt: new Date(),
};

function mockOwnership(t: any): void {
  const session = {
    withTransaction: async (operation: () => Promise<unknown>) => operation(),
    endSession: async () => {},
  };

  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(
    WorkerOwnership as any,
    'findOneAndUpdate',
    async () => testOwnershipRecord
  );
  t.mock.method(
    WorkerOwnership as any,
    'updateOne',
    async () => ({ matchedCount: 1 })
  );
}

function historyEntry(overrides: Record<string, unknown> = {}) {
  return {
    field: 'currentSemesterEndDate',
    cycleKey: '2026/2027-S1',
    date: '2026-12-13',
    yearOfStudy: 'Year 2',
    archivedAt,
    ...overrides,
  };
}

test('completion history produces a semester completion campaign', () => {
  const campaign = parseCampaignHistoryEntry(historyEntry());

  assert.equal(campaign?.campaignType, 'semester_completion_campaign');
  assert.equal(campaign?.academicYear, '2026/2027');
  assert.equal(campaign?.semesterNumber, 1);
  assert.equal(campaign?.yearOfStudy, 'Year 2');
  assert.equal(campaign?.isFinalSemester, undefined);
  assert.equal(campaign?.scheduledFor?.getTime(), archivedAt.getTime());
});

test('final-semester completion history preserves finality', () => {
  const campaign = parseCampaignHistoryEntry(historyEntry({
    cycleKey: '2026/2027-S2',
    isFinalSemester: true,
  }));

  assert.equal(campaign?.campaignType, 'semester_completion_campaign');
  assert.equal(campaign?.semesterNumber, 2);
  assert.equal(campaign?.isFinalSemester, true);
});

test('next-semester history uses the encoded semester', () => {
  const campaign = parseCampaignHistoryEntry(historyEntry({
    field: 'nextSemesterStartDate',
    cycleKey: '2026/2027-S2',
  }));

  assert.equal(campaign?.campaignType, 'semester_commencement_campaign');
  assert.equal(campaign?.academicYear, '2026/2027');
  assert.equal(campaign?.semesterNumber, 2);
});

test('academic-year start history commences semester one', () => {
  const campaign = parseCampaignHistoryEntry(historyEntry({
    field: 'academicYearStartDate',
    cycleKey: '2027/2028-YEAR_START',
  }));

  assert.equal(campaign?.campaignType, 'semester_commencement_campaign');
  assert.equal(campaign?.academicYear, '2027/2028');
  assert.equal(campaign?.semesterNumber, 1);
});

test('missing or blank year-of-study snapshots are skipped', () => {
  assert.equal(parseCampaignHistoryEntry(historyEntry({
    yearOfStudy: undefined,
  })), null);

  assert.equal(parseCampaignHistoryEntry(historyEntry({
    yearOfStudy: '   ',
  })), null);
});

test('malformed cycle keys, academic years and dates are skipped', () => {
  assert.equal(parseCampaignHistoryEntry(historyEntry({
    cycleKey: '2026/2027-YEAR_START',
  })), null);

  assert.equal(parseCampaignHistoryEntry(historyEntry({
    cycleKey: '2026/2028-S1',
  })), null);

  assert.equal(parseCampaignHistoryEntry(historyEntry({
    date: '2026-02-30',
  })), null);

  assert.equal(parseCampaignHistoryEntry(historyEntry({
    archivedAt: undefined,
  })), null);
});

test('reconciliation creates a pending delivery from valid history', async (t) => {
  mockOwnership(t);

  const calendar: any = {
    _id: 'calendar-campaign-test-1',
    user: 'student-campaign-test-1',
    dateHistory: [historyEntry()],
  };
  const created: any[] = [];

  t.mock.method(AcademicCalendar as any, 'find', () => ({
    sort() { return this; },
    async limit() { return [calendar]; },
  }));

  t.mock.method(AcademicCalendarDelivery as any, 'create', async (documents: any, options: any) => {
    assert.ok(options.session);
    const data = documents[0];
    created.push(data);
    return documents;
  });

  const count = await reconcileAcademicCalendarHistory();

  assert.equal(count, 1);
  assert.equal(created.length, 1);
  assert.equal(created[0].recipient, calendar.user);
  assert.equal(created[0].calendar, calendar._id);
  assert.equal(created[0].taskType, 'semester_completion_campaign');
  assert.equal(created[0].academicYear, '2026/2027');
  assert.equal(created[0].semesterNumber, 1);
  assert.equal(created[0].yearOfStudy, 'Year 2');
  assert.equal(created[0].isFinalSemester, undefined);
  assert.equal(created[0].scheduledFor.getTime(), archivedAt.getTime());
  assert.equal(created[0].status, 'pending');
  assert.match(
    created[0].dedupeKey,
    /semester_completion_campaign:2026\/2027-S1$/,
  );
});

test('duplicate delivery keys are safely ignored', async (t) => {
  mockOwnership(t);

  const calendar: any = {
    _id: 'calendar-campaign-test-duplicate',
    user: 'student-campaign-test-duplicate',
    dateHistory: [historyEntry()],
  };

  let findCount = 0;
  let createCount = 0;

  t.mock.method(AcademicCalendar as any, 'find', () => ({
    sort() { return this; },
    async limit() {
      findCount += 1;
      return findCount === 2 ? [] : [calendar];
    },
  }));

  t.mock.method(AcademicCalendarDelivery as any, 'create', async (_documents: any, options: any) => {
    assert.ok(options.session);
    createCount += 1;
    const error: any = new Error('Duplicate delivery key');
    error.code = 11000;
    throw error;
  });

  assert.equal(await reconcileAcademicCalendarHistory(), 0);
  assert.equal(await reconcileAcademicCalendarHistory(), 0);
  assert.equal(await reconcileAcademicCalendarHistory(), 0);
  assert.equal(createCount, 2);
});


test('a calendar with multiple campaign history entries creates distinct deliveries', async (t) => {
  mockOwnership(t);

  const calendar: any = {
    _id: 'calendar-campaign-test-multiple',
    user: 'student-campaign-test-multiple',
    dateHistory: [
      historyEntry(),
      historyEntry({
        field: 'nextSemesterStartDate',
        cycleKey: '2026/2027-S2',
        date: '2027-01-10',
      }),
    ],
  };
  const created: any[] = [];

  t.mock.method(AcademicCalendar as any, 'find', () => ({
    sort() { return this; },
    async limit() { return [calendar]; },
  }));

  t.mock.method(AcademicCalendarDelivery as any, 'create', async (documents: any, options: any) => {
    assert.ok(options.session);
    const data = documents[0];
    created.push(data);
    return documents;
  });

  const count = await reconcileAcademicCalendarHistory();

  assert.equal(count, 2);
  assert.equal(created.length, 2);
  assert.deepEqual(
    created.map((item) => item.taskType),
    [
      'semester_completion_campaign',
      'semester_commencement_campaign',
    ],
  );
  assert.notEqual(created[0].dedupeKey, created[1].dedupeKey);
  assert.equal(created[0].status, 'pending');
  assert.equal(created[1].status, 'pending');
});

test('a calendar without a recipient creates no campaign delivery', async (t) => {
  mockOwnership(t);

  const calendar: any = {
    _id: 'calendar-campaign-test-no-recipient',
    dateHistory: [historyEntry()],
  };
  let createCount = 0;

  t.mock.method(AcademicCalendar as any, 'find', () => ({
    sort() { return this; },
    async limit() { return [calendar]; },
  }));

  t.mock.method(AcademicCalendarDelivery as any, 'create', async (_documents: any, options: any) => {
    assert.ok(options.session);
    createCount += 1;
  });

  const count = await reconcileAcademicCalendarHistory();

  assert.equal(count, 0);
  assert.equal(createCount, 0);
});
