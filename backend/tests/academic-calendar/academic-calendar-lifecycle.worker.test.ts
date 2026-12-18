import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';

import { AcademicCalendar } from '../../src/models/AcademicCalendar';
import { AcademicProfile } from '../../src/models/AcademicProfile';
import { WorkerOwnership } from '../../src/models/WorkerOwnership';
import {
  processAcademicCalendarTransitions,
  transitionCalendar,
} from '../../src/workers/academic-calendar-lifecycle.worker';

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
  assert.equal(inspectedUpdate.$push.dateHistory.isFinalSemester, false);
});

test('semester completion stores the exact year-of-study snapshot', async (t) => {
  let inspectedUpdate: any;

  t.mock.method(AcademicProfile as any, 'findOne', async () => ({
    yearOfStudy: 'Year 2',
  }));

  t.mock.method(AcademicCalendar as any, 'updateOne', async (_filter: any, update: any) => {
    inspectedUpdate = update;
    return { modifiedCount: 1 };
  });

  await transitionCalendar(
    fixture({ user: 'user-test-snapshot' }),
    new Date('2026-12-21T00:30:00.000Z')
  );

  assert.equal(
    inspectedUpdate.$push.dateHistory.yearOfStudy,
    'Year 2'
  );
  assert.equal(inspectedUpdate.$push.dateHistory.isFinalSemester, false);
});

test('final semester completion records final-semester status', async (t) => {
  let inspectedUpdate: any;

  t.mock.method(AcademicProfile as any, 'findOne', async () => ({
    yearOfStudy: 'Year 2',
  }));

  t.mock.method(AcademicCalendar as any, 'updateOne', async (_filter: any, update: any) => {
    inspectedUpdate = update;
    return { modifiedCount: 1 };
  });

  await transitionCalendar(
    fixture({
      user: 'user-test-final-semester',
      currentSemester: 2,
      currentSemesterEndCycleKey: '2026/2027-S2',
    }),
    new Date('2026-12-21T00:30:00.000Z')
  );

  assert.equal(inspectedUpdate.$push.dateHistory.cycleKey, '2026/2027-S2');
  assert.equal(inspectedUpdate.$push.dateHistory.isFinalSemester, true);
});

test('semester commencement stores the exact year-of-study snapshot', async (t) => {
  let inspectedUpdate: any;

  t.mock.method(AcademicProfile as any, 'findOne', async () => ({
    yearOfStudy: 'Year 3',
    mainUnits: [],
    commonUnits: [],
    otherUnits: [],
    academicHistory: [],
  }));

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
      user: 'user-test-snapshot',
      lastCompletedSemester: 1,
      nextSemesterStartDate: '2027-01-10',
      nextSemesterStartDateSource: 'student',
      nextSemesterStartCycleKey: '2026/2027-S2',
    }),
    new Date('2027-01-10T01:00:00.000Z')
  );

  assert.equal(
    inspectedUpdate.$push.dateHistory.yearOfStudy,
    'Year 3'
  );
});

test('profile lookup failure does not prevent semester completion', async (t) => {
  let inspectedUpdate: any;

  t.mock.method(AcademicProfile as any, 'findOne', async () => {
    throw new Error('Simulated profile lookup failure');
  });

  t.mock.method(console, 'error', () => {});

  t.mock.method(AcademicCalendar as any, 'updateOne', async (_filter: any, update: any) => {
    inspectedUpdate = update;
    return { modifiedCount: 1 };
  });

  await transitionCalendar(
    fixture({ user: 'user-test-snapshot' }),
    new Date('2026-12-21T00:30:00.000Z')
  );

  assert.equal(inspectedUpdate.$set.semesterStatus, 'holiday');
  assert.equal(
    Object.prototype.hasOwnProperty.call(inspectedUpdate.$push.dateHistory, 'yearOfStudy'),
    false
  );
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


test('archives current units at the seven-day cutoff before the next semester', async (t) => {
  let inspectedFilter: any;
  let inspectedUpdate: any;

  const profile: any = {
    _id: 'profile-test-1',
    __v: 4,
    yearOfStudy: 'Year 2',
    mainUnits: ['Mathematics'],
    commonUnits: ['Communication'],
    otherUnits: ['Research'],
    unitDetails: [
      { category: 'mainUnits', unit: 'Mathematics', fullName: 'Applied Mathematics', code: 'MTH101' },
      { category: 'commonUnits', unit: 'Communication', fullName: 'Communication Skills', code: 'COM101' },
    ],
    academicHistory: [],
  };

  t.mock.method(AcademicProfile as any, 'findOne', async () => profile);
  t.mock.method(AcademicProfile as any, 'updateOne', async (filter: any, update: any) => {
    inspectedFilter = filter;
    inspectedUpdate = update;
    return { modifiedCount: 1 };
  });
  t.mock.method(AcademicCalendar as any, 'updateOne', async () => ({ modifiedCount: 0 }));

  await transitionCalendar(
    fixture({
      semesterStatus: 'holiday',
      currentSemester: undefined,
      currentSemesterEndDate: undefined,
      currentSemesterEndDateSource: undefined,
      currentSemesterEndCycleKey: undefined,
      user: 'user-test-1',
      lastCompletedSemester: 1,
      nextSemesterStartDate: '2027-01-10',
      nextSemesterStartCycleKey: '2026/2027-S2',
    }),
    new Date('2027-01-03T01:00:00.000Z')
  );

  assert.equal(inspectedFilter._id, 'profile-test-1');
  assert.equal(inspectedFilter.__v, 4);
  assert.equal(inspectedFilter['academicHistory.periodKey'].$ne, '2026/2027|Year 2|S1');

  const archived = inspectedUpdate.$push.academicHistory;
  assert.equal(archived.periodKey, '2026/2027|Year 2|S1');
  assert.equal(archived.academicYear, '2026/2027');
  assert.equal(archived.yearOfStudy, 'Year 2');
  assert.equal(archived.semester, 1);
  assert.deepEqual(archived.mainUnits, ['Mathematics']);
  assert.deepEqual(archived.commonUnits, ['Communication']);
  assert.deepEqual(archived.otherUnits, ['Research']);
  assert.equal(archived.unitDetails[0].code, 'MTH101');

  assert.deepEqual(inspectedUpdate.$set, {
    mainUnits: [],
    commonUnits: [],
    otherUnits: [],
    unitDetails: [],
    activeUnit: '',
  });
  assert.equal(inspectedUpdate.$inc.__v, 1);
});

test('archives units if the worker resumes on the semester start date', async (t) => {
  let profileLookupCalled = false;
  let archivedPeriod: any;

  const profile: any = {
    _id: 'profile-delayed-worker',
    __v: 0,
    yearOfStudy: 'Year 2',
    mainUnits: ['Mathematics'],
    commonUnits: [],
    otherUnits: [],
    unitDetails: [],
    academicHistory: [],
  };

  t.mock.method(AcademicProfile as any, 'findOne', async () => {
    profileLookupCalled = true;
    return profile;
  });
  t.mock.method(AcademicProfile as any, 'updateOne', async (_filter: any, update: any) => {
    archivedPeriod = update.$push.academicHistory;
    return { modifiedCount: 1 };
  });
  t.mock.method(AcademicCalendar as any, 'updateOne', async () => ({ modifiedCount: 1 }));

  await transitionCalendar(
    fixture({
      semesterStatus: 'holiday',
      currentSemester: undefined,
      currentSemesterEndDate: undefined,
      currentSemesterEndDateSource: undefined,
      currentSemesterEndCycleKey: undefined,
      user: 'user-test-1',
      lastCompletedSemester: 1,
      nextSemesterStartDate: '2027-01-10',
      nextSemesterStartCycleKey: '2026/2027-S2',
    }),
    new Date('2027-01-10T01:00:00.000Z')
  );

  assert.equal(profileLookupCalled, true);
  assert.equal(archivedPeriod.periodKey, '2026/2027|Year 2|S1');
  assert.equal(archivedPeriod.yearOfStudy, 'Year 2');
});

test('uses the old academic year and final semester key before a new academic year', async (t) => {
  let inspectedUpdate: any;

  const profile: any = {
    _id: 'profile-test-final',
    __v: 0,
    yearOfStudy: 'Year 2',
    mainUnits: ['Final Project'],
    commonUnits: [],
    otherUnits: [],
    unitDetails: [],
    academicHistory: [],
  };

  t.mock.method(AcademicProfile as any, 'findOne', async () => profile);
  t.mock.method(AcademicProfile as any, 'updateOne', async (_filter: any, update: any) => {
    inspectedUpdate = update;
    return { modifiedCount: 1 };
  });
  t.mock.method(AcademicCalendar as any, 'updateOne', async () => ({ modifiedCount: 0 }));

  await transitionCalendar(
    fixture({
      semesterStatus: 'holiday',
      currentSemester: undefined,
      currentSemesterEndDate: undefined,
      currentSemesterEndDateSource: undefined,
      currentSemesterEndCycleKey: undefined,
      user: 'user-test-1',
      lastCompletedSemester: 2,
      academicYearStartDate: '2027-09-01',
      academicYearStartCycleKey: '2027/2028-YEAR_START',
    }),
    new Date('2027-08-25T01:00:00.000Z')
  );

  assert.equal(inspectedUpdate.$push.academicHistory.periodKey, '2026/2027|Year 2|S2');
  assert.equal(inspectedUpdate.$push.academicHistory.academicYear, '2026/2027');
  assert.equal(inspectedUpdate.$push.academicHistory.yearOfStudy, 'Year 2');
  assert.equal(inspectedUpdate.$push.academicHistory.semester, 2);
});


test('semester start is postponed when course-unit archival compare-and-set conflicts', async (t) => {
  let calendarWrites = 0;

  t.mock.method(AcademicProfile as any, 'findOne', async () => ({
    _id: 'profile-archive-conflict',
    __v: 3,
    yearOfStudy: 'Year 2',
    mainUnits: ['Mathematics'],
    commonUnits: [],
    otherUnits: [],
    unitDetails: [],
    academicHistory: [],
  }));

  t.mock.method(AcademicProfile as any, 'updateOne', async () => ({
    matchedCount: 0,
    modifiedCount: 0,
  }));

  t.mock.method(AcademicCalendar as any, 'updateOne', async () => {
    calendarWrites += 1;
    return { modifiedCount: 1 };
  });

  await transitionCalendar(
    fixture({
      semesterStatus: 'holiday',
      currentSemester: undefined,
      user: 'user-archive-conflict',
      lastCompletedSemester: 1,
      nextSemesterStartDate: '2027-01-10',
      nextSemesterStartDateSource: 'student',
      nextSemesterStartCycleKey: '2026/2027-S2',
    }),
    new Date('2027-01-10T01:00:00.000Z')
  );

  assert.equal(calendarWrites, 0);
});

test('lifecycle worker does not scan or process calendars when ownership is denied', async (t) => {
  let calendarScans = 0;

  t.mock.method(
    WorkerOwnership as any,
    'findOneAndUpdate',
    async () => null
  );

  t.mock.method(AcademicCalendar as any, 'find', () => {
    calendarScans += 1;
    throw new Error('Calendar scan must not run without ownership');
  });

  await processAcademicCalendarTransitions();

  assert.equal(calendarScans, 0);
});

test('lifecycle worker stops before transition writes when its transaction fence is lost', async (t) => {
  let calendarWrites = 0;
  let profileReads = 0;
  let fenceChecks = 0;

  const ownershipRecord = {
    workerName: 'academic-calendar-lifecycle',
    ownerType: 'node' as const,
    ownerId: 'academic-calendar-lifecycle-test-owner',
    generation: 1,
    leaseUntil: new Date(Date.now() + 90_000),
    lastHeartbeatAt: new Date(),
  };

  const calendar = {
    _id: { toString: () => 'lifecycle-calendar-fence-test' },
  };

  const query = {
    sort() {
      return this;
    },
    limit: async () => [calendar],
  };

  const session = {
    withTransaction: async (operation: () => Promise<unknown>) => operation(),
    endSession: async () => {},
  };

  t.mock.method(
    WorkerOwnership as any,
    'findOneAndUpdate',
    async () => ownershipRecord
  );

  t.mock.method(
    WorkerOwnership as any,
    'updateOne',
    async () => {
      fenceChecks += 1;
      return { matchedCount: 0 };
    }
  );

  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(AcademicCalendar as any, 'find', () => query);

  t.mock.method(AcademicCalendar as any, 'updateOne', async () => {
    calendarWrites += 1;
    return { modifiedCount: 1 };
  });

  t.mock.method(AcademicProfile as any, 'findOne', async () => {
    profileReads += 1;
    return null;
  });

  t.mock.method(console, 'warn', () => {});

  await processAcademicCalendarTransitions();

  assert.ok(fenceChecks >= 1, 'the transaction ownership fence should be checked');
  assert.equal(calendarWrites, 0, 'calendar transition writes must not run');
  assert.equal(profileReads, 0, 'profile archival reads must not run');
});
