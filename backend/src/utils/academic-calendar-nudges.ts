/**
 * Pure planning logic for the two academic-calendar nudges. No database access here,
 * so every timing rule can be tested on its own.
 *
 *  - enter_date: the student is on holiday and has no start date for what comes next.
 *    Due two weeks after a semester ends, or 3¾ months (114 days) after the last semester of
 *    the year for programmes with two or fewer semesters a year, which have a long holiday.
 *  - enter_end_date: a semester is running, has no end date, and began 3¾ months (114 days) ago.
 *  - get_ready: the next semester / academic year begins in 1 to 7 days.
 *
 * Nudges are only planned between 08:00 and 20:00 in the student's own timezone.
 */

export interface NudgeCalendar {
  _id?: unknown;
  timezone?: string;
  semesterStatus?: string;
  currentAcademicYear?: string;
  semestersPerYear?: number;
  currentSemester?: number;
  lastCompletedSemester?: number;
  currentSemesterEndDate?: string | null;
  createdAt?: Date | string | null;
  courseDurationYears?: number;
  courseDurationMonths?: number;
  nextSemesterStartDate?: string | null;
  nextSemesterStartDateSource?: string | null;
  academicYearStartDate?: string | null;
  academicYearStartDateSource?: string | null;
  dateHistory?: Array<{ field?: string; cycleKey?: string; date?: string }>;
}

export type NudgeKind = 'enter_date' | 'enter_end_date' | 'get_ready';
export type CalendarDateField = 'currentSemesterEndDate' | 'nextSemesterStartDate' | 'academicYearStartDate';

export interface PlannedNudge {
  kind: NudgeKind;
  dedupeKey: string;
  title: string;
  content: string;
  pushBody: string;
}

export const ENTER_DATE_AFTER_DAYS = 14;
export const LONG_HOLIDAY_AFTER_DAYS = 114;
export const END_DATE_AFTER_START_DAYS = 114;
export const ENTER_DATE_WINDOW_DAYS = 60;
export const GET_READY_WINDOW_DAYS = 7;
export const SEND_FROM_HOUR = 8;
export const SEND_BEFORE_HOUR = 20;

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];

export function isValidDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1000) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month &&
    date.getUTCDate() === day
  );
}

function toUtcMs(dateKey: string): number {
  const [year, month, day] = dateKey.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

export function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((toUtcMs(toKey) - toUtcMs(fromKey)) / 86_400_000);
}

function zonedParts(timezone: string, now: Date): Record<string, string> | null {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const values: Record<string, string> = {};
    for (const part of parts) {
      if (part.type !== 'literal') values[part.type] = part.value;
    }
    return values.year && values.month && values.day && values.hour ? values : null;
  } catch {
    return null;
  }
}

function nextAcademicYear(year: string): string | null {
  const match = /^(\d{4})\/(\d{4})$/.exec(year);
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (end !== start + 1 || start >= 9998) return null;
  return `${start + 1}/${start + 2}`;
}

function ordinalWord(value: number): string {
  return ORDINALS[value - 1] || `${value}th`;
}

function parseYearNumber(yearOfStudy: string | null | undefined): number | null {
  const match = String(yearOfStudy || '').trim().match(/^Year ([1-6])$/i);
  return match ? Number(match[1]) : null;
}

function dateLabel(dateKey: string): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return `${DAY_NAMES[weekday]} ${day} ${MONTH_NAMES[month - 1]}`;
}

export function clip(text: string, max = 200): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function latestEndDate(calendar: NudgeCalendar, cycleKey: string): string | null {
  const history = Array.isArray(calendar.dateHistory) ? calendar.dateHistory : [];
  for (let i = history.length - 1; i >= 0; i--) {
    const entry = history[i];
    if (entry?.field === 'currentSemesterEndDate' && entry.cycleKey === cycleKey && isValidDateKey(entry.date)) {
      return entry.date;
    }
  }
  return null;
}

/** The date a calendar needs next: an end date while a semester runs, a start date on holiday. */
export function applicableDateField(calendar: NudgeCalendar): CalendarDateField | null {
  const perYear = calendar.semestersPerYear;
  if (!Number.isInteger(perYear) || (perYear as number) < 1) return null;
  if (calendar.semesterStatus === 'active') return 'currentSemesterEndDate';
  if (calendar.semesterStatus !== 'holiday') return null;
  const done = calendar.lastCompletedSemester;
  if (!Number.isInteger(done) || (done as number) < 1 || (done as number) > (perYear as number)) return null;
  return done === perYear ? 'academicYearStartDate' : 'nextSemesterStartDate';
}

function localToday(timezone: string | undefined, now: Date): string | null {
  if (!timezone) return null;
  const zoned = zonedParts(timezone, now);
  if (!zoned) return null;
  const hour = Number(zoned.hour);
  if (hour < SEND_FROM_HOUR || hour >= SEND_BEFORE_HOUR) return null;
  return `${zoned.year}-${zoned.month}-${zoned.day}`;
}

function dateKeyInZone(timezone: string, instant: unknown): string | null {
  const when = instant instanceof Date ? instant : new Date(String(instant ?? ''));
  if (Number.isNaN(when.getTime())) return null;
  const zoned = zonedParts(timezone, when);
  return zoned ? `${zoned.year}-${zoned.month}-${zoned.day}` : null;
}

/**
 * The day the running semester began. The lifecycle worker archives it when the semester starts;
 * a calendar created mid-semester has no such entry, so its creation day stands in.
 */
function semesterStartDate(calendar: NudgeCalendar, year: string, semester: number): string | null {
  const field = semester === 1 ? 'academicYearStartDate' : 'nextSemesterStartDate';
  const cycleKey = semester === 1 ? `${year}-YEAR_START` : `${year}-S${semester}`;
  const history = Array.isArray(calendar.dateHistory) ? calendar.dateHistory : [];
  for (let i = history.length - 1; i >= 0; i--) {
    const entry = history[i];
    if (entry?.field === field && entry.cycleKey === cycleKey && isValidDateKey(entry.date)) {
      return entry.date;
    }
  }
  return calendar.timezone ? dateKeyInZone(calendar.timezone, calendar.createdAt) : null;
}

function planEndDateNudge(calendar: NudgeCalendar, now: Date): PlannedNudge | null {
  const perYear = calendar.semestersPerYear;
  const semester = calendar.currentSemester;
  if (
    !Number.isInteger(perYear) || !Number.isInteger(semester) ||
    (semester as number) < 1 || (semester as number) > (perYear as number)
  ) return null;

  const year = calendar.currentAcademicYear;
  const id = String(calendar._id ?? '');
  if (!year || !id) return null;

  // Any end date, even a malformed one, means the student has dealt with it.
  if (calendar.currentSemesterEndDate) return null;

  const today = localToday(calendar.timezone, now);
  if (!today) return null;

  const started = semesterStartDate(calendar, year, semester as number);
  if (!started) return null;

  const since = daysBetween(started, today);
  if (since < END_DATE_AFTER_START_DAYS || since > END_DATE_AFTER_START_DAYS + ENTER_DATE_WINDOW_DAYS) return null;

  const content = `Your ${ordinalWord(semester as number)} semester of ${year} began a few months ago, but we don't have its end date yet. Add it so your calendar and reminders stay accurate — tap to open your academic calendar.`;

  return {
    kind: 'enter_end_date',
    dedupeKey: `calnudge:enter_end_date:${id}:${year}-S${semester}`,
    title: 'Add your semester end date',
    content,
    pushBody: clip(content),
  };
}

export function planNudge(
  calendar: NudgeCalendar,
  now: Date,
  yearOfStudy?: string | null,
): PlannedNudge | null {
  if (calendar.semesterStatus === 'active') return planEndDateNudge(calendar, now);
  if (calendar.semesterStatus !== 'holiday') return null;

  const completed = calendar.lastCompletedSemester;
  const perYear = calendar.semestersPerYear;
  if (
    !Number.isInteger(completed) || !Number.isInteger(perYear) ||
    (completed as number) < 1 || (completed as number) > (perYear as number)
  ) return null;

  const year = calendar.currentAcademicYear;
  if (!year || !calendar.timezone) return null;

  const today = localToday(calendar.timezone, now);
  if (!today) return null;

  const done = completed as number;
  const isFinal = done === perYear;
  const newYear = isFinal ? nextAcademicYear(year) : year;
  if (!newYear) return null;

  const nextSemester = isFinal ? 1 : done + 1;
  const cycleKey = isFinal ? `${newYear}-YEAR_START` : `${year}-S${nextSemester}`;
  const date = isFinal ? calendar.academicYearStartDate : calendar.nextSemesterStartDate;
  const source = isFinal ? calendar.academicYearStartDateSource : calendar.nextSemesterStartDateSource;

  // A student in the last year of their programme has nothing to prepare for.
  const studyYear = parseYearNumber(yearOfStudy);
  const totalYears =
    Math.max(0, Number(calendar.courseDurationYears) || 0) +
    Math.max(0, Number(calendar.courseDurationMonths) || 0) / 12;
  const lastYear = totalYears > 0 ? Math.ceil(totalYears - 1e-9) : 0;
  if (isFinal && studyYear !== null && lastYear > 0 && studyYear >= lastYear) return null;
  const nextYearLabel =
    isFinal && studyYear !== null && studyYear < 6 && (lastYear === 0 || studyYear + 1 <= lastYear)
      ? `Year ${studyYear + 1}`
      : null;

  const id = String(calendar._id ?? '');
  if (!id) return null;

  if (!date) {
    const endDate = latestEndDate(calendar, `${year}-S${done}`);
    if (!endDate) return null;
    const since = daysBetween(endDate, today);
    // Programmes with two or fewer semesters a year break for about four months after the last one.
    const after = isFinal && (perYear as number) <= 2 ? LONG_HOLIDAY_AFTER_DAYS : ENTER_DATE_AFTER_DAYS;
    if (since < after || since > after + ENTER_DATE_WINDOW_DAYS) return null;

    const title = isFinal ? 'Add your new academic year dates' : 'Add your next semester dates';
    const content = isFinal
      ? `Your ${year} academic year has ended. Add the date ${newYear} begins so we can help you get ready${
          nextYearLabel ? ` for ${nextYearLabel}` : ''
        } — tap to open your academic calendar.`
      : `Your ${ordinalWord(done)} semester of ${year} ended a couple of weeks ago. Add the start date of your ${ordinalWord(
          nextSemester,
        )} semester so we can help you get ready — tap to open your academic calendar.`;

    return {
      kind: 'enter_date',
      dedupeKey: `calnudge:enter_date:${id}:${cycleKey}`,
      title,
      content,
      pushBody: clip(content),
    };
  }

  if (!isValidDateKey(date)) return null;
  const until = daysBetween(today, date);
  if (until < 1 || until > GET_READY_WINDOW_DAYS) return null;

  const when = until === 1 ? 'tomorrow' : until === GET_READY_WINDOW_DAYS ? 'in a week' : `in ${until} days`;
  const label = dateLabel(date);
  const fromClassmates =
    source === 'borrowed' || source === 'consensus'
      ? ' This date comes from other students on your course — tap to confirm or change it.'
      : '';

  const title = isFinal ? 'A new academic year is coming' : 'Get ready for your next semester';
  const content = isFinal
    ? `The ${newYear} academic year begins ${when} (${label}). ${
        nextYearLabel ? `You'll move up to ${nextYearLabel}. ` : ''
      }Have your course units ready to add for your first semester.${fromClassmates}`
    : `Your ${ordinalWord(nextSemester)} semester of ${year} begins ${when} (${label}). Take a moment to plan ahead and have your course units ready to add.${fromClassmates}`;

  return {
    kind: 'get_ready',
    dedupeKey: `calnudge:get_ready:${id}:${cycleKey}`,
    title,
    content,
    pushBody: clip(content),
  };
}
