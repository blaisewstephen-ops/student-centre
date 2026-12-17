import {
  areAcademicallyCompatible,
  mapAcademicDateToRecipientYear,
  type AcademicCompatibilityProfile,
} from './academic-calendar-compatibility.service';

export type BorrowableDateField =
  | 'currentSemesterEndDate'
  | 'nextSemesterStartDate'
  | 'academicYearStartDate';

type CalendarStatus = 'active' | 'holiday';
type DateSource = 'student' | 'borrowed' | 'consensus';

export interface BorrowingCalendar {
  currentAcademicYear: string;
  semestersPerYear: number;
  courseDurationYears: number;
  courseDurationMonths: number;
  semesterStatus: CalendarStatus;
  currentSemester?: number;
  lastCompletedSemester?: number;
  currentSemesterEndDate?: string;
  currentSemesterEndDateSource?: DateSource;
  currentSemesterEndCycleKey?: string;
  nextSemesterStartDate?: string;
  nextSemesterStartDateSource?: DateSource;
  nextSemesterStartCycleKey?: string;
  academicYearStartDate?: string;
  academicYearStartDateSource?: DateSource;
  academicYearStartCycleKey?: string;
}

export interface BorrowingProfile extends AcademicCompatibilityProfile {}

export interface BorrowingCandidate {
  profile: BorrowingProfile;
  calendar: BorrowingCalendar;
}

export interface BorrowedDateSuggestion {
  field: BorrowableDateField;
  date: string;
  cycleKey: string;
  source: 'borrowed';
}

interface ApplicableDate {
  field: BorrowableDateField;
  cycleKey: string;
  position: number;
}

function nextAcademicYearStartKey(academicYear: string): string {
  const nextStartYear = Number(academicYear.slice(0, 4)) + 1;
  return `${nextStartYear}/${nextStartYear + 1}-YEAR_START`;
}

function getCycleKey(
  calendar: BorrowingCalendar,
  field: BorrowableDateField,
): string | undefined {
  switch (field) {
    case 'currentSemesterEndDate':
      return calendar.currentSemesterEndCycleKey;
    case 'nextSemesterStartDate':
      return calendar.nextSemesterStartCycleKey;
    case 'academicYearStartDate':
      return calendar.academicYearStartCycleKey;
  }
}

function applicableDate(calendar: BorrowingCalendar): ApplicableDate | null {
  if (calendar.semesterStatus === 'active') {
    const semester = calendar.currentSemester;
    if (
      !Number.isInteger(semester) ||
      semester! < 1 ||
      semester! > calendar.semestersPerYear
    ) return null;

    return {
      field: 'currentSemesterEndDate',
      cycleKey: `${calendar.currentAcademicYear}-S${semester}`,
      position: semester!,
    };
  }

  const completed = calendar.lastCompletedSemester;
  if (
    !Number.isInteger(completed) ||
    completed! < 1 ||
    completed! > calendar.semestersPerYear
  ) return null;

  if (completed! < calendar.semestersPerYear) {
    return {
      field: 'nextSemesterStartDate',
      cycleKey: `${calendar.currentAcademicYear}-S${completed! + 1}`,
      position: completed!,
    };
  }

  return {
    field: 'academicYearStartDate',
    cycleKey: nextAcademicYearStartKey(calendar.currentAcademicYear),
    position: completed!,
  };
}

/**
 * Selects a date from a compatible student's calendar without exposing
 * donor identity. Only student-entered or consensus dates from the donor's
 * current applicable cycle can be used. Existing recipient dates are never
 * replaced, including dates previously marked as borrowed.
 */
export function findBorrowedDateSuggestion(
  recipientProfile: BorrowingProfile,
  recipientCalendar: BorrowingCalendar,
  candidates: BorrowingCandidate[],
): BorrowedDateSuggestion | null {
  const recipientContext = applicableDate(recipientCalendar);
  if (!recipientContext) return null;

  const recipientDate = recipientCalendar[recipientContext.field];
  if (recipientDate) return null;

  let agreedSuggestion: BorrowedDateSuggestion | null = null;

  for (const candidate of candidates) {
    if (!areAcademicallyCompatible(recipientProfile, candidate.profile)) {
      continue;
    }

    const donor = candidate.calendar;
    if (
      donor.semesterStatus !== recipientCalendar.semesterStatus ||
      donor.semestersPerYear !== recipientCalendar.semestersPerYear ||
      donor.courseDurationYears !== recipientCalendar.courseDurationYears ||
      donor.courseDurationMonths !== recipientCalendar.courseDurationMonths
    ) continue;

    const donorContext = applicableDate(donor);
    if (
      !donorContext ||
      donorContext.field !== recipientContext.field ||
      donorContext.position !== recipientContext.position
    ) continue;

    const date = donor[donorContext.field];
    const source = donor[`${donorContext.field}Source` as keyof BorrowingCalendar];
    const donorCycleKey = getCycleKey(donor, donorContext.field);

    if (
      typeof date !== 'string' ||
      (source !== 'student' && source !== 'consensus') ||
      donorCycleKey !== donorContext.cycleKey
    ) continue;

    const mappedDate = mapAcademicDateToRecipientYear(
      date,
      donor.currentAcademicYear,
      recipientCalendar.currentAcademicYear,
    );
    if (!mappedDate) continue;

    if (agreedSuggestion && agreedSuggestion.date !== mappedDate) {
      return null;
    }

    agreedSuggestion = {
      field: recipientContext.field,
      date: mappedDate,
      cycleKey: recipientContext.cycleKey,
      source: 'borrowed',
    };
  }

  return agreedSuggestion;
}
