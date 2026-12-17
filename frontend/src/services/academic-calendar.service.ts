import { api } from './api';

export type AcademicCalendarDateSource = 'student' | 'borrowed' | 'consensus';

export interface AcademicCalendar {
  id?: string;
  courseDurationYears: number;
  courseDurationMonths: number;
  currentAcademicYear: string;
  semestersPerYear: number;
  semesterStatus: 'active' | 'holiday';
  timezone: string;
  currentSemester?: number;
  lastCompletedSemester?: number;
  currentSemesterEndDate?: string;
  nextSemesterStartDate?: string;
  academicYearStartDate?: string;
  currentSemesterEndDateSource?: AcademicCalendarDateSource;
  nextSemesterStartDateSource?: AcademicCalendarDateSource;
  academicYearStartDateSource?: AcademicCalendarDateSource;
}

function isValidCalendarDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year, month, day] = value.split('-').map(Number);
  if (year < 1000) return false;

  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month &&
    date.getUTCDate() === day
  );
}

function isValidCalendarTimezone(value: unknown): boolean {
  if (typeof value !== 'string' || !value.trim() || value.length > 100) {
    return false;
  }

  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

export function hasCompleteAcademicCalendar(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const calendar = value as Record<string, unknown>;
  const years = calendar.courseDurationYears;
  const months = calendar.courseDurationMonths;
  const semesters = calendar.semestersPerYear;
  const academicYear = calendar.currentAcademicYear;

  if (
    !Number.isInteger(years) ||
    (years as number) < 0 ||
    (years as number) > 20 ||
    !Number.isInteger(months) ||
    (months as number) < 0 ||
    (months as number) > 11 ||
    (years as number) + (months as number) <= 0 ||
    !Number.isInteger(semesters) ||
    (semesters as number) < 1 ||
    (semesters as number) > 4 ||
    typeof academicYear !== 'string'
  ) {
    return false;
  }

  const yearMatch = /^(\d{4})\/(\d{4})$/.exec(academicYear);
  if (
    !yearMatch ||
    Number(yearMatch[1]) < 1000 ||
    Number(yearMatch[2]) !== Number(yearMatch[1]) + 1 ||
    !isValidCalendarTimezone(calendar.timezone)
  ) {
    return false;
  }

  if (calendar.semesterStatus === 'active') {
    if (
      !Number.isInteger(calendar.currentSemester) ||
      (calendar.currentSemester as number) < 1 ||
      (calendar.currentSemester as number) > (semesters as number)
    ) {
      return false;
    }
  } else if (calendar.semesterStatus === 'holiday') {
    if (
      !Number.isInteger(calendar.lastCompletedSemester) ||
      (calendar.lastCompletedSemester as number) < 1 ||
      (calendar.lastCompletedSemester as number) > (semesters as number)
    ) {
      return false;
    }
  } else {
    return false;
  }

  for (const field of [
    'currentSemesterEndDate',
    'nextSemesterStartDate',
    'academicYearStartDate',
  ]) {
    const date = calendar[field];
    if (date !== undefined && date !== null && date !== '' && !isValidCalendarDate(date)) {
      return false;
    }
  }

  return true;
}

export interface AcademicCalendarResponse {
  yearOfStudy: string;
  calendar: AcademicCalendar | null;
}

export type AcademicCalendarDraft = Omit<AcademicCalendar, 'id'>;

export async function fetchAcademicCalendar(): Promise<AcademicCalendarResponse> {
  const { data } = await api.get<AcademicCalendarResponse>('/academic-calendar/me');
  return data;
}

export async function saveAcademicCalendar(
  calendar: AcademicCalendarDraft
): Promise<AcademicCalendar> {
  const { data } = await api.put<{ calendar: AcademicCalendar }>(
    '/academic-calendar/me',
    calendar
  );
  return data.calendar;
}
