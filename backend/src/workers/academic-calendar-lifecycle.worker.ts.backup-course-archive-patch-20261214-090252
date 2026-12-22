import { AcademicCalendar } from '../models/AcademicCalendar';

const POLL_INTERVAL_MS = 60_000;
const BATCH_LIMIT = 200;

let workerStarted = false;
let running = false;
let lastProcessedId: any = null;

function isValidDateKey(value: unknown): value is string {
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

function localDateKey(timezone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const values: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }

  if (!values.year || !values.month || !values.day) {
    throw new Error(`Could not determine local date for timezone ${timezone}.`);
  }

  return `${values.year}-${values.month}-${values.day}`;
}

function nextAcademicYear(year: string): string | null {
  const match = /^(\d{4})\/(\d{4})$/.exec(year);
  if (!match) return null;

  const start = Number(match[1]);
  const end = Number(match[2]);

  if (end !== start + 1 || start >= 9998) return null;

  return `${start + 1}/${start + 2}`;
}

export async function transitionCalendar(calendar: any, now: Date): Promise<void> {
  let today: string;

  try {
    today = localDateKey(calendar.timezone, now);
  } catch (error: any) {
    console.error(
      '[AcademicCalendarLifecycle] Invalid timezone:',
      calendar._id.toString(),
      error?.message || error,
    );
    return;
  }

  if (calendar.semesterStatus === 'active' && calendar.currentSemesterEndDate) {
    if (!isValidDateKey(calendar.currentSemesterEndDate)) {
      console.error(
        '[AcademicCalendarLifecycle] Invalid active end date:',
        calendar._id.toString(),
        calendar.currentSemesterEndDate,
      );
      return;
    }
  }

  if (
    calendar.semesterStatus === 'active' &&
    calendar.currentSemesterEndDate &&
    today > calendar.currentSemesterEndDate
  ) {
    const semester = calendar.currentSemester;
    const year = calendar.currentAcademicYear;

    if (
      !Number.isInteger(semester) ||
      semester < 1 ||
      semester > calendar.semestersPerYear
    ) {
      console.error('[AcademicCalendarLifecycle] Invalid active semester:', calendar._id.toString());
      return;
    }

    const expectedCycleKey = `${year}-S${semester}`;
    if (
      calendar.currentSemesterEndCycleKey &&
      calendar.currentSemesterEndCycleKey !== expectedCycleKey
    ) {
      console.error('[AcademicCalendarLifecycle] Active end-date cycle mismatch:', calendar._id.toString());
      return;
    }

    const cycleKey = expectedCycleKey;

    const historyEntry = {
      field: 'currentSemesterEndDate',
      cycleKey,
      date: calendar.currentSemesterEndDate,
      ...(calendar.currentSemesterEndDateSource
        ? { source: calendar.currentSemesterEndDateSource }
        : {}),
      archivedAt: now,
    };

    const result = await AcademicCalendar.updateOne(
      {
        _id: calendar._id,
        semesterStatus: 'active',
        currentAcademicYear: year,
        currentSemester: semester,
        timezone: calendar.timezone,
        currentSemesterEndDate: calendar.currentSemesterEndDate,
      },
      {
        $set: {
          semesterStatus: 'holiday',
          lastCompletedSemester: semester,
        },
        $unset: {
          currentSemester: 1,
          currentSemesterEndDate: 1,
          currentSemesterEndDateSource: 1,
          currentSemesterEndCycleKey: 1,
        },
        $push: { dateHistory: historyEntry },
      },
    );

    if (result.modifiedCount === 1) {
      console.log('[AcademicCalendarLifecycle] Semester ended:', calendar._id.toString());
    }

    return;
  }

  if (calendar.semesterStatus !== 'holiday') return;

  const completed = calendar.lastCompletedSemester;

  if (
    !Number.isInteger(completed) ||
    completed < 1 ||
    completed > calendar.semestersPerYear
  ) {
    return;
  }

  const isFinalSemester = completed === calendar.semestersPerYear;
  const field = isFinalSemester
    ? 'academicYearStartDate'
    : 'nextSemesterStartDate';
  const date = isFinalSemester
    ? calendar.academicYearStartDate
    : calendar.nextSemesterStartDate;
  const source = isFinalSemester
    ? calendar.academicYearStartDateSource
    : calendar.nextSemesterStartDateSource;
  const storedCycleKey = isFinalSemester
    ? calendar.academicYearStartCycleKey
    : calendar.nextSemesterStartCycleKey;

  if (!date) return;

  if (!isValidDateKey(date)) {
    console.error(
      '[AcademicCalendarLifecycle] Invalid holiday start date:',
      calendar._id.toString(),
      field,
      date,
    );
    return;
  }

  if (today < date) return;

  const year = calendar.currentAcademicYear;
  const newYear = isFinalSemester ? nextAcademicYear(year) : year;

  if (isFinalSemester && !newYear) {
    console.error(
      '[AcademicCalendarLifecycle] Cannot safely advance invalid academic year:',
      calendar._id.toString(),
      year,
    );
    return;
  }

  const expectedCycleKey = isFinalSemester
    ? `${newYear}-YEAR_START`
    : `${year}-S${completed + 1}`;

  if (storedCycleKey && storedCycleKey !== expectedCycleKey) {
    console.error('[AcademicCalendarLifecycle] Holiday start-date cycle mismatch:', calendar._id.toString());
    return;
  }

  const cycleKey = expectedCycleKey;

  const historyEntry = {
    field,
    cycleKey,
    date,
    ...(source ? { source } : {}),
    archivedAt: now,
  };

  const set: Record<string, unknown> = {
    semesterStatus: 'active',
    currentSemester: isFinalSemester ? 1 : completed + 1,
  };

  if (isFinalSemester) set.currentAcademicYear = newYear;

  const unset: Record<string, 1> = isFinalSemester
    ? {
        lastCompletedSemester: 1,
        academicYearStartDate: 1,
        academicYearStartDateSource: 1,
        academicYearStartCycleKey: 1,
      }
    : {
        lastCompletedSemester: 1,
        nextSemesterStartDate: 1,
        nextSemesterStartDateSource: 1,
        nextSemesterStartCycleKey: 1,
      };

  const filter: Record<string, unknown> = {
    _id: calendar._id,
    semesterStatus: 'holiday',
    currentAcademicYear: year,
    lastCompletedSemester: completed,
    timezone: calendar.timezone,
    [field]: date,
  };

  const result = await AcademicCalendar.updateOne(
    filter,
    {
      $set: set,
      $unset: unset,
      $push: { dateHistory: historyEntry },
    },
  );

  if (result.modifiedCount === 1) {
    console.log(
      '[AcademicCalendarLifecycle] Semester started:',
      calendar._id.toString(),
      isFinalSemester ? newYear : year,
      isFinalSemester ? 1 : completed + 1,
    );
  }
}

export async function processAcademicCalendarTransitions(): Promise<void> {
  if (running) return;
  running = true;

  try {
    const eligibilityFilter = {
      $or: [
        {
          semesterStatus: 'active',
          currentSemesterEndDate: { $exists: true, $ne: null },
        },
        {
          semesterStatus: 'holiday',
          $or: [
            { nextSemesterStartDate: { $exists: true, $ne: null } },
            { academicYearStartDate: { $exists: true, $ne: null } },
          ],
        },
      ],
    };

    const query: Record<string, unknown> = lastProcessedId
      ? { ...eligibilityFilter, _id: { $gt: lastProcessedId } }
      : eligibilityFilter;

    const calendars = await AcademicCalendar.find(query)
      .sort({ _id: 1 })
      .limit(BATCH_LIMIT);

    if (calendars.length === 0) {
      // Wrap on the next sweep so records behind the cursor are revisited.
      lastProcessedId = null;
      return;
    }

    lastProcessedId = calendars[calendars.length - 1]._id;
    const now = new Date();

    for (const calendar of calendars) {
      try {
        await transitionCalendar(calendar, now);
      } catch (error: any) {
        console.error(
          '[AcademicCalendarLifecycle] Calendar transition failed:',
          calendar._id.toString(),
          error?.message || error,
        );
      }
    }
  } catch (error: any) {
    console.error(
      '[AcademicCalendarLifecycle] Worker cycle failed:',
      error?.message || error,
    );
  } finally {
    running = false;
  }
}

export function startAcademicCalendarLifecycleWorker(): void {
  if (workerStarted) return;

  workerStarted = true;

  console.log('[AcademicCalendarLifecycle] Worker started.');
  void processAcademicCalendarTransitions();

  setInterval(() => {
    void processAcademicCalendarTransitions();
  }, POLL_INTERVAL_MS);
}
