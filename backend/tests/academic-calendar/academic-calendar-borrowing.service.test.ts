import assert from 'node:assert/strict';
import test from 'node:test';

import {
  findBorrowedDateSuggestion,
  type BorrowingCalendar,
  type BorrowingProfile,
} from '../../src/services/academic-calendar-borrowing.service';

function profile(overrides: Partial<BorrowingProfile> = {}): BorrowingProfile {
  return {
    institutionId: 'institution-1',
    country: 'Kenya',
    institution: 'Example University',
    semestersPerYear: 2,
    courseDurationYears: 4,
    courseDurationMonths: 0,
    ...overrides,
  };
}

function activeCalendar(overrides: Partial<BorrowingCalendar> = {}): BorrowingCalendar {
  return {
    currentAcademicYear: '2026/2027',
    semestersPerYear: 2,
    courseDurationYears: 4,
    courseDurationMonths: 0,
    semesterStatus: 'active',
    currentSemester: 1,
    ...overrides,
  };
}

test('borrows a same-position active semester date and maps its academic year', () => {
  const donor = activeCalendar({
    currentAcademicYear: '2026/2027',
    currentSemesterEndDate: '2026-12-20',
    currentSemesterEndDateSource: 'student',
    currentSemesterEndCycleKey: '2026/2027-S1',
  });

  const recipient = activeCalendar({ currentAcademicYear: '2028/2029' });

  assert.deepEqual(
    findBorrowedDateSuggestion(profile(), recipient, [
      { profile: profile(), calendar: donor },
    ]),
    {
      field: 'currentSemesterEndDate',
      date: '2028-12-20',
      cycleKey: '2028/2029-S1',
      source: 'borrowed',
    },
  );
});

test('does not borrow from a different semester position', () => {
  const donor = activeCalendar({
    currentSemester: 2,
    currentSemesterEndDate: '2027-05-20',
    currentSemesterEndDateSource: 'student',
    currentSemesterEndCycleKey: '2026/2027-S2',
  });

  assert.equal(
    findBorrowedDateSuggestion(profile(), activeCalendar(), [
      { profile: profile(), calendar: donor },
    ]),
    null,
  );
});

test('borrows a non-final holiday next-semester date only at the same completed semester', () => {
  const recipient: BorrowingCalendar = {
    ...activeCalendar(),
    semesterStatus: 'holiday',
    lastCompletedSemester: 1,
  };
  const donor: BorrowingCalendar = {
    ...recipient,
    currentAcademicYear: '2026/2027',
    nextSemesterStartDate: '2027-01-10',
    nextSemesterStartDateSource: 'student',
    nextSemesterStartCycleKey: '2026/2027-S2',
  };

  assert.deepEqual(
    findBorrowedDateSuggestion(
      profile(),
      { ...recipient, currentAcademicYear: '2028/2029' },
      [{ profile: profile(), calendar: donor }],
    ),
    {
      field: 'nextSemesterStartDate',
      date: '2029-01-10',
      cycleKey: '2028/2029-S2',
      source: 'borrowed',
    },
  );
});

test('borrows final-semester holiday academic-year start dates', () => {
  const recipient: BorrowingCalendar = {
    ...activeCalendar(),
    currentAcademicYear: '2028/2029',
    semesterStatus: 'holiday',
    lastCompletedSemester: 2,
  };
  const donor: BorrowingCalendar = {
    ...recipient,
    currentAcademicYear: '2026/2027',
    academicYearStartDate: '2027-09-01',
    academicYearStartDateSource: 'consensus',
    academicYearStartCycleKey: '2027/2028-YEAR_START',
  };

  assert.deepEqual(
    findBorrowedDateSuggestion(profile(), recipient, [
      { profile: profile(), calendar: donor },
    ]),
    {
      field: 'academicYearStartDate',
      date: '2029-09-01',
      cycleKey: '2029/2030-YEAR_START',
      source: 'borrowed',
    },
  );
});

test('never overwrites an existing recipient date, including a borrowed date', () => {
  const recipient = activeCalendar({
    currentSemesterEndDate: '2028-12-18',
    currentSemesterEndDateSource: 'borrowed',
  });
  const donor = activeCalendar({
    currentSemesterEndDate: '2026-12-20',
    currentSemesterEndDateSource: 'student',
    currentSemesterEndCycleKey: '2026/2027-S1',
  });

  assert.equal(
    findBorrowedDateSuggestion(profile(), recipient, [
      { profile: profile(), calendar: donor },
    ]),
    null,
  );
});

test('rejects borrowed donors and stale donor cycle keys', () => {
  const borrowedDonor = activeCalendar({
    currentSemesterEndDate: '2026-12-20',
    currentSemesterEndDateSource: 'borrowed',
    currentSemesterEndCycleKey: '2026/2027-S1',
  });
  const staleDonor = activeCalendar({
    currentSemesterEndDate: '2026-12-20',
    currentSemesterEndDateSource: 'student',
    currentSemesterEndCycleKey: '2025/2026-S1',
  });

  for (const donor of [borrowedDonor, staleDonor]) {
    assert.equal(
      findBorrowedDateSuggestion(profile(), activeCalendar(), [
        { profile: profile(), calendar: donor },
      ]),
      null,
    );
  }
});

test('rejects incompatible institutions, durations, and semester counts', () => {
  const donor = activeCalendar({
    currentSemesterEndDate: '2026-12-20',
    currentSemesterEndDateSource: 'student',
    currentSemesterEndCycleKey: '2026/2027-S1',
  });

  const incompatibleProfiles = [
    profile({ institutionId: 'institution-2' }),
    profile({ courseDurationYears: 3 }),
    profile({ semestersPerYear: 3 }),
  ];

  for (const candidateProfile of incompatibleProfiles) {
    assert.equal(
      findBorrowedDateSuggestion(profile(), activeCalendar(), [
        { profile: candidateProfile, calendar: donor },
      ]),
      null,
    );
  }
});

test('rejects invalid mapped dates instead of shifting them', () => {
  const donor = activeCalendar({
    currentAcademicYear: '2023/2024',
    currentSemesterEndDate: '2024-02-29',
    currentSemesterEndDateSource: 'student',
    currentSemesterEndCycleKey: '2023/2024-S1',
  });
  const recipient = activeCalendar({ currentAcademicYear: '2025/2026' });

  assert.equal(
    findBorrowedDateSuggestion(profile(), recipient, [
      { profile: profile(), calendar: donor },
    ]),
    null,
  );
});

test('does not borrow from an invalid donor academic position', () => {
  const donor = activeCalendar({
    currentSemester: 3,
    currentSemesterEndDate: '2026-12-20',
    currentSemesterEndDateSource: 'student',
    currentSemesterEndCycleKey: '2026/2027-S3',
  });

  assert.equal(
    findBorrowedDateSuggestion(profile(), activeCalendar(), [
      { profile: profile(), calendar: donor },
    ]),
    null,
  );
});


test('does not borrow when eligible donors disagree on the mapped date', () => {
  const donorA = activeCalendar({
    currentSemesterEndDate: '2026-12-20',
    currentSemesterEndDateSource: 'student',
    currentSemesterEndCycleKey: '2026/2027-S1',
  });
  const donorB = activeCalendar({
    currentSemesterEndDate: '2026-12-22',
    currentSemesterEndDateSource: 'consensus',
    currentSemesterEndCycleKey: '2026/2027-S1',
  });

  assert.equal(
    findBorrowedDateSuggestion(profile(), activeCalendar({ currentAcademicYear: '2028/2029' }), [
      { profile: profile(), calendar: donorA },
      { profile: profile(), calendar: donorB },
    ]),
    null,
  );
});

test('borrows when all eligible donors agree on the mapped date', () => {
  const donor = activeCalendar({
    currentSemesterEndDate: '2026-12-20',
    currentSemesterEndDateSource: 'student',
    currentSemesterEndCycleKey: '2026/2027-S1',
  });

  assert.deepEqual(
    findBorrowedDateSuggestion(profile(), activeCalendar({ currentAcademicYear: '2028/2029' }), [
      { profile: profile(), calendar: donor },
      { profile: profile(), calendar: { ...donor } },
    ]),
    {
      field: 'currentSemesterEndDate',
      date: '2028-12-20',
      cycleKey: '2028/2029-S1',
      source: 'borrowed',
    },
  );
});
