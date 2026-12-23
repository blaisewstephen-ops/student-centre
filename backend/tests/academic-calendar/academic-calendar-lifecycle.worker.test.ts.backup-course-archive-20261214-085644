import assert from 'node:assert/strict';
import test from 'node:test';

import { AcademicCalendar } from '../../src/models/AcademicCalendar';
import { transitionCalendar } from '../../src/workers/academic-calendar-lifecycle.worker';

function fixture(overrides: Record<string, any> = {}) {
  return {
    _id: { toString: () => 'calendar-test-1' },
    timezone: 'Africa/Nairobi',
    semesterStatus: 'active',
    currentAcademicYear: '2026/2027',
    semestersPerYear: 2,
    currentSemester: 1,
    currentSemesterEndDate: '2026-12-20',
    currentSemesterEndDateSource: 'student',
    currentSemesterEndCycleKey: '2026/2027-S1',
    lastCompletedSemester: undefined,
    nextSemesterStartDate: undefined,
    academicYearStartDate: undefined,
    ...overrides,
  };
}

test('semester end moves an active calendar into holiday and archives its date', async (t) => {
  let inspectedFilter: any;
  let inspectedUpdate: any;

  t.mock.method(AcademicCalendar as any, 'updateOne', async (filter: any, update: any) => {
    inspectedFilter = filter;
    inspectedUpdate = update;
    return { modifiedCount: 1 };
  });

  await transitionCalendar(
    fixture(),
    new Date('2026-12-21T00:30:00.000Z')
  );

  assert.equal(inspectedFilter.semesterStatus, 'active');
  assert.equal(inspectedFilter.currentAcademicYear, '2026/2027');
  assert.equal(inspectedFilter.currentSemester, 1);
  assert.equal(inspectedFilter.timezone, 'Africa/Nairobi');
  assert.equal(inspectedFilter.currentSemesterEndDate, '2026-12-20');

  assert.equal(inspectedUpdate.$set.semesterStatus, 'holiday');
  assert.equal(inspectedUpdate.$set.lastCompletedSemester, 1);
  assert.deepEqual(inspectedUpdate.$unset, {
    currentSemester: 1,
    currentSemesterEndDate: 1,
    currentSemesterEndDateSource: 1,
    currentSemesterEndCycleKey: 1,
  });

  assert.equal(inspectedUpdate.$push.dateHistory.field, 'currentSemesterEndDate');
  assert.equal(inspectedUpdate.$push.dateHistory.cycleKey, '2026/2027-S1');
  assert.equal(inspectedUpdate.$push.dateHistory.date, '2026-12-20');
  assert.equal(inspectedUpdate.$push.dateHistory.source, 'student');
});

test('next semester start reactivates the calendar and advances the semester', async (t) => {
  let inspectedFilter: any;
  let inspectedUpdate: any;

  t.mock.method(AcademicCalendar as any, 'updateOne', async (filter: any, update: any) => {
    inspectedFilter = filter;
    inspectedUpdate = update;
    return { modifiedCount: 1 };
  });

  await transitionCalendar(
    fixture({
      semesterStatus: 'holiday',
      currentSemester: undefined,
      currentSemesterEndDate: undefined,
      currentSemesterEndDateSource: undefined,
      currentSemesterEndCycleKey: undefined,
      lastCompletedSemester: 1,
      nextSemesterStartDate: '2027-01-10',
      nextSemesterStartDateSource: 'student',
      nextSemesterStartCycleKey: '2026/2027-S2',
    }),
    new Date('2027-01-10T01:00:00.000Z')
  );

  assert.equal(inspectedFilter.semesterStatus, 'holiday');
  assert.equal(inspectedFilter.currentAcademicYear, '2026/2027');
  assert.equal(inspectedFilter.lastCompletedSemester, 1);
  assert.equal(inspectedFilter.timezone, 'Africa/Nairobi');
  assert.equal(inspectedFilter.nextSemesterStartDate, '2027-01-10');

  assert.equal(inspectedUpdate.$set.semesterStatus, 'active');
  assert.equal(inspectedUpdate.$set.currentSemester, 2);
  assert.deepEqual(inspectedUpdate.$unset, {
    lastCompletedSemester: 1,
    nextSemesterStartDate: 1,
    nextSemesterStartDateSource: 1,
    nextSemesterStartCycleKey: 1,
  });

  assert.equal(inspectedUpdate.$push.dateHistory.cycleKey, '2026/2027-S2');
});

test('final semester start advances academic year and resets semester to one', async (t) => {
  let inspectedUpdate: any;

  t.mock.method(AcademicCalendar as any, 'updateOne', async (_filter: any, update: any) => {
    inspectedUpdate = update;
    return { modifiedCount: 1 };
  });

  await transitionCalendar(
    fixture({
      semesterStatus: 'holiday',
      currentSemester: undefined,
      currentSemesterEndDate: undefined,
      currentSemesterEndDateSource: undefined,
      currentSemesterEndCycleKey: undefined,
      lastCompletedSemester: 2,
      academicYearStartDate: '2027-09-01',
      academicYearStartDateSource: 'consensus',
      academicYearStartCycleKey: '2027/2028-YEAR_START',
    }),
    new Date('2027-09-01T01:00:00.000Z')
  );

  assert.equal(inspectedUpdate.$set.semesterStatus, 'active');
  assert.equal(inspectedUpdate.$set.currentAcademicYear, '2027/2028');
  assert.equal(inspectedUpdate.$set.currentSemester, 1);
  assert.deepEqual(inspectedUpdate.$unset, {
    lastCompletedSemester: 1,
    academicYearStartDate: 1,
    academicYearStartDateSource: 1,
    academicYearStartCycleKey: 1,
  });

  assert.equal(inspectedUpdate.$push.dateHistory.cycleKey, '2027/2028-YEAR_START');
  assert.equal(inspectedUpdate.$push.dateHistory.source, 'consensus');
});

test('mismatched active semester cycle key prevents transition', async (t) => {
  let updateCalled = false;

  t.mock.method(AcademicCalendar as any, 'updateOne', async () => {
    updateCalled = true;
    return { modifiedCount: 1 };
  });

  t.mock.method(console, 'error', () => {});

  await transitionCalendar(
    fixture({ currentSemesterEndCycleKey: '2025/2026-S1' }),
    new Date('2026-12-21T00:30:00.000Z')
  );

  assert.equal(updateCalled, false);
});


test('invalid legacy active end date is ignored', async (t) => {
  let updateCalled = false;

  t.mock.method(AcademicCalendar as any, 'updateOne', async () => {
    updateCalled = true;
    return { modifiedCount: 1 };
  });
  t.mock.method(console, 'error', () => {});

  await transitionCalendar(
    fixture({ currentSemesterEndDate: '2026-02-30' }),
    new Date('2026-03-05T00:00:00.000Z')
  );

  assert.equal(updateCalled, false);
});

test('invalid legacy holiday start date is ignored', async (t) => {
  let updateCalled = false;

  t.mock.method(AcademicCalendar as any, 'updateOne', async () => {
    updateCalled = true;
    return { modifiedCount: 1 };
  });
  t.mock.method(console, 'error', () => {});

  await transitionCalendar(
    fixture({
      semesterStatus: 'holiday',
      currentSemester: undefined,
      currentSemesterEndDate: undefined,
      currentSemesterEndDateSource: undefined,
      currentSemesterEndCycleKey: undefined,
      lastCompletedSemester: 1,
      nextSemesterStartDate: '2027-02-30',
      nextSemesterStartCycleKey: '2026/2027-S2',
    }),
    new Date('2027-03-05T00:00:00.000Z')
  );

  assert.equal(updateCalled, false);
});
