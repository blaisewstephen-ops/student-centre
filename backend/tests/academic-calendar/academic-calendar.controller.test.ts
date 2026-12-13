import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response } from 'express';
import { AcademicCalendar } from '../../src/models/AcademicCalendar';
import { AcademicProfile } from '../../src/models/AcademicProfile';
import { saveMyAcademicCalendar } from '../../src/controllers/academic-calendar.controller';

const USER_ID = '64b000000000000000000001';

function harness() {
  const state: { status: number; body: any } = { status: 200, body: null };
  const res = {
    status(code: number) {
      state.status = code;
      return this;
    },
    json(body: any) {
      state.body = body;
      return this;
    },
  };
  return {
    res: res as unknown as Response,
    get status() { return state.status; },
    get body() { return state.body; },
  };
}

function request(body: Record<string, unknown>): Request {
  return {
    user: { userId: USER_ID },
    body,
  } as unknown as Request;
}

function baseBody(overrides: Record<string, unknown> = {}) {
  return {
    courseDurationYears: 4,
    courseDurationMonths: 0,
    currentAcademicYear: '2026/2027',
    semestersPerYear: 2,
    semesterStatus: 'active',
    timezone: 'Africa/Nairobi',
    currentSemester: 1,
    currentSemesterEndDate: '2026-12-20',
    ...overrides,
  };
}

function mockProfile(t: any) {
  t.mock.method(AcademicProfile as any, 'findOne', () => ({
    select: async () => ({ _id: 'profile-test-id' }),
  }));
}

function mockExistingCalendar(t: any, calendar: any = null) {
  t.mock.method(AcademicCalendar as any, 'findOne', () => ({
    lean: async () => calendar,
  }));
}

function mockNoBorrowingCandidates(t: any) {
  t.mock.method(AcademicProfile as any, 'find', () => ({
    select() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => [],
  }));
}

function mockSave(t: any) {
  const captured: { filter?: any; update?: any; options?: any } = {};
  t.mock.method(
    AcademicCalendar as any,
    'findOneAndUpdate',
    async (filter: any, update: any, options: any) => {
      captured.filter = filter;
      captured.update = update;
      captured.options = options;
      return { _id: 'calendar-test-id', ...update.$set };
    },
  );
  return captured;
}

test('active calendar save removes all holiday-only dates and fields', async (t) => {
  mockProfile(t);
  mockExistingCalendar(t, {
    currentSemesterEndDate: '2026-12-20',
    currentSemesterEndDateSource: 'consensus',
    currentSemesterEndCycleKey: '2026/2027-S1',
  });
  const captured = mockSave(t);
  const h = harness();

  await saveMyAcademicCalendar(request(baseBody()), h.res);

  assert.equal(h.status, 200);
  assert.equal(captured.filter.user, USER_ID);
  assert.equal(captured.update.$set.currentSemester, 1);
  assert.equal(captured.update.$set.currentSemesterEndDate, '2026-12-20');
  assert.equal(captured.update.$set.currentSemesterEndDateSource, 'consensus');
  assert.equal(captured.update.$set.currentSemesterEndCycleKey, '2026/2027-S1');

  for (const field of [
    'lastCompletedSemester',
    'nextSemesterStartDate',
    'nextSemesterStartDateSource',
    'nextSemesterStartCycleKey',
    'academicYearStartDate',
    'academicYearStartDateSource',
    'academicYearStartCycleKey',
  ]) {
    assert.equal(captured.update.$unset[field], 1, `${field} should be unset`);
  }
});

test('non-final holiday save retains only the next-semester start date', async (t) => {
  mockProfile(t);
  mockExistingCalendar(t);
  const captured = mockSave(t);
  const h = harness();

  await saveMyAcademicCalendar(
    request(baseBody({
      semesterStatus: 'holiday',
      lastCompletedSemester: 1,
      nextSemesterStartDate: '2027-01-10',
    })),
    h.res,
  );

  assert.equal(h.status, 200);
  assert.equal(captured.update.$set.lastCompletedSemester, 1);
  assert.equal(captured.update.$set.nextSemesterStartDate, '2027-01-10');
  assert.equal(captured.update.$set.nextSemesterStartDateSource, 'student');
  assert.equal(captured.update.$set.nextSemesterStartCycleKey, '2026/2027-S2');

  for (const field of [
    'currentSemester',
    'currentSemesterEndDate',
    'currentSemesterEndDateSource',
    'currentSemesterEndCycleKey',
    'academicYearStartDate',
    'academicYearStartDateSource',
    'academicYearStartCycleKey',
  ]) {
    assert.equal(captured.update.$unset[field], 1, `${field} should be unset`);
  }
});

test('final-semester holiday save retains only the next academic-year start date', async (t) => {
  mockProfile(t);
  mockExistingCalendar(t);
  const captured = mockSave(t);
  const h = harness();

  await saveMyAcademicCalendar(
    request(baseBody({
      semesterStatus: 'holiday',
      lastCompletedSemester: 2,
      nextSemesterStartDate: '2027-01-10',
      academicYearStartDate: '2027-09-01',
    })),
    h.res,
  );

  assert.equal(h.status, 200);
  assert.equal(captured.update.$set.lastCompletedSemester, 2);
  assert.equal(captured.update.$set.academicYearStartDate, '2027-09-01');
  assert.equal(captured.update.$set.academicYearStartDateSource, 'student');
  assert.equal(captured.update.$set.academicYearStartCycleKey, '2027/2028-YEAR_START');

  for (const field of [
    'currentSemester',
    'currentSemesterEndDate',
    'currentSemesterEndDateSource',
    'currentSemesterEndCycleKey',
    'nextSemesterStartDate',
    'nextSemesterStartDateSource',
    'nextSemesterStartCycleKey',
  ]) {
    assert.equal(captured.update.$unset[field], 1, `${field} should be unset`);
  }
});


test('borrows a compatible student\'s current semester end date', async (t) => {
  const recipientProfile = {
    _id: 'recipient-profile',
    institutionId: 'shared-institution-id',
    country: 'Kenya',
    institution: 'Example Institution',
  };

  const donorProfile = {
    user: 'donor-user',
    institutionId: 'shared-institution-id',
    country: 'Kenya',
    institution: 'Example Institution',
  };

  const donorCalendar = {
    user: 'donor-user',
    currentAcademicYear: '2026/2027',
    semestersPerYear: 2,
    courseDurationYears: 4,
    courseDurationMonths: 0,
    semesterStatus: 'active',
    currentSemester: 1,
    currentSemesterEndDate: '2026-12-18',
    currentSemesterEndDateSource: 'student',
    currentSemesterEndCycleKey: '2026/2027-S1',
  };

  let profileQuery: any;
  let calendarQuery: any;
  const updateCalls: any[] = [];

  t.mock.method(AcademicProfile as any, 'findOne', () => ({
    select: async () => recipientProfile,
  }));

  t.mock.method(AcademicProfile as any, 'find', (query: any) => {
    profileQuery = query;
    return {
      select() {
        return this;
      },
      limit() {
        return this;
      },
      lean: async () => [donorProfile],
    };
  });

  t.mock.method(AcademicCalendar as any, 'findOne', () => ({
    lean: async () => null,
  }));

  t.mock.method(AcademicCalendar as any, 'find', (query: any) => {
    calendarQuery = query;
    return {
      select() {
        return this;
      },
      lean: async () => [donorCalendar],
    };
  });

  t.mock.method(
    AcademicCalendar as any,
    'findOneAndUpdate',
    async (filter: any, update: any, options: any) => {
      updateCalls.push({ filter, update, options });

      if (updateCalls.length === 1) {
        return {
          user: USER_ID,
          ...update.$set,
        };
      }

      return {
        user: USER_ID,
        ...updateCalls[0].update.$set,
        ...update.$set,
      };
    },
  );

  const h = harness();

  await saveMyAcademicCalendar(
    request(baseBody({ currentSemesterEndDate: undefined })),
    h.res,
  );

  assert.equal(h.status, 200);
  assert.equal(h.body.calendar.currentSemesterEndDate, '2026-12-18');
  assert.equal(h.body.calendar.currentSemesterEndDateSource, 'borrowed');
  assert.equal(
    h.body.calendar.currentSemesterEndCycleKey,
    '2026/2027-S1',
  );

  assert.equal(String(profileQuery.institutionId), 'shared-institution-id');
  assert.deepEqual(calendarQuery.user.$in, ['donor-user']);

  assert.equal(updateCalls.length, 2);

  const borrowingUpdate = updateCalls[1];

  assert.equal(borrowingUpdate.filter.user, USER_ID);
  assert.equal(borrowingUpdate.filter.semesterStatus, 'active');
  assert.equal(borrowingUpdate.filter.currentAcademicYear, '2026/2027');
  assert.equal(borrowingUpdate.filter.currentSemester, 1);
  assert.deepEqual(
    borrowingUpdate.filter.currentSemesterEndDate,
    { $in: [null, ''] },
  );

  assert.equal(
    borrowingUpdate.update.$set.currentSemesterEndDate,
    '2026-12-18',
  );
  assert.equal(
    borrowingUpdate.update.$set.currentSemesterEndDateSource,
    'borrowed',
  );
  assert.equal(
    borrowingUpdate.update.$set.currentSemesterEndCycleKey,
    '2026/2027-S1',
  );
  assert.equal(borrowingUpdate.options.new, true);
  assert.equal(borrowingUpdate.options.runValidators, true);
});

test('active save replaces a stale cycle key when the semester changes but the date stays the same', async (t) => {
  mockProfile(t);
  mockNoBorrowingCandidates(t);
  mockExistingCalendar(t, {
    currentSemesterEndDate: '2026-12-20',
    currentSemesterEndDateSource: 'consensus',
    currentSemesterEndCycleKey: '2026/2027-S1',
  });
  const captured = mockSave(t);
  const h = harness();

  await saveMyAcademicCalendar(
    request(baseBody({ currentSemester: 2 })),
    h.res,
  );

  assert.equal(h.status, 200);
  assert.equal(captured.update.$set.currentSemesterEndDate, '2026-12-20');
  assert.equal(captured.update.$set.currentSemesterEndDateSource, 'consensus');
  assert.equal(captured.update.$set.currentSemesterEndCycleKey, '2026/2027-S2');
});

test('non-final holiday save replaces a stale cycle key when the academic year changes but the date stays the same', async (t) => {
  mockProfile(t);
  mockNoBorrowingCandidates(t);
  mockExistingCalendar(t, {
    nextSemesterStartDate: '2027-01-10',
    nextSemesterStartDateSource: 'consensus',
    nextSemesterStartCycleKey: '2026/2027-S2',
  });
  const captured = mockSave(t);
  const h = harness();

  await saveMyAcademicCalendar(
    request(baseBody({
      currentAcademicYear: '2027/2028',
      semesterStatus: 'holiday',
      lastCompletedSemester: 1,
      nextSemesterStartDate: undefined,
    })),
    h.res,
  );

  assert.equal(h.status, 200);
  assert.equal(captured.update.$set.nextSemesterStartCycleKey, '2027/2028-S2');
});

test('final-semester holiday save replaces a stale academic-year key when the academic year changes but the date stays the same', async (t) => {
  mockProfile(t);
  mockNoBorrowingCandidates(t);
  mockExistingCalendar(t, {
    academicYearStartDate: '2027-09-01',
    academicYearStartDateSource: 'consensus',
    academicYearStartCycleKey: '2027/2028-YEAR_START',
  });
  const captured = mockSave(t);
  const h = harness();

  await saveMyAcademicCalendar(
    request(baseBody({
      currentAcademicYear: '2027/2028',
      semesterStatus: 'holiday',
      lastCompletedSemester: 2,
      academicYearStartDate: undefined,
    })),
    h.res,
  );

  assert.equal(h.status, 200);
  assert.equal(captured.update.$set.academicYearStartCycleKey, '2028/2029-YEAR_START');
});
