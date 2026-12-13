export interface TimetableOccurrenceEntry {
  dayOfWeek: number;
  startTime: string;
  endTime?: string;
  durationMinutes?: number;
}

export interface TimetableOccurrence {
  localDateKey: string;
  startAt: Date;
  endAt: Date;
}

interface LocalDateTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function formatter(timezone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
}

function localParts(date: Date, format: Intl.DateTimeFormat): LocalDateTime {
  const parts = format.formatToParts(date);
  const values: Record<string, number> = {};

  for (const part of parts) {
    if (part.type !== 'literal') {
      values[part.type] = Number(part.value);
    }
  }

  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
  };
}

function sameLocalTime(a: LocalDateTime, b: LocalDateTime): boolean {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute &&
    a.second === b.second
  );
}

function localDateKey(date: Pick<LocalDateTime, 'year' | 'month' | 'day'>): string {
  return [
    String(date.year).padStart(4, '0'),
    String(date.month).padStart(2, '0'),
    String(date.day).padStart(2, '0'),
  ].join('-');
}

function addLocalDays(
  date: Pick<LocalDateTime, 'year' | 'month' | 'day'>,
  days: number
): { year: number; month: number; day: number } {
  const result = new Date(Date.UTC(date.year, date.month - 1, date.day + days));

  return {
    year: result.getUTCFullYear(),
    month: result.getUTCMonth() + 1,
    day: result.getUTCDate(),
  };
}

/**
 * Converts a wall-clock time in an IANA timezone to UTC.
 * Ambiguous DST times resolve to the earlier instant.
 * Nonexistent DST wall-clock times are rejected.
 */
function localDateTimeToUtc(
  local: LocalDateTime,
  timezone: string,
  format: Intl.DateTimeFormat
): Date {
  const wallClockUtc = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    local.hour,
    local.minute,
    local.second
  );

  const offsets = new Set<number>();

  // Sample surrounding instants to discover both sides of a DST transition.
  for (let hours = -36; hours <= 36; hours += 6) {
    const sample = new Date(wallClockUtc + hours * 60 * 60 * 1000);
    const parts = localParts(sample, format);
    const representedAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );

    offsets.add(representedAsUtc - sample.getTime());
  }

  const matches: number[] = [];

  for (const offset of offsets) {
    const candidate = wallClockUtc - offset;
    const candidateParts = localParts(new Date(candidate), format);

    if (sameLocalTime(candidateParts, local)) {
      matches.push(candidate);
    }
  }

  if (!matches.length) {
    throw new RangeError(
      `The local time ${localDateKey(local)} ${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')} does not exist in ${timezone}.`
    );
  }

  return new Date(Math.min(...matches));
}

function parseTime(value: string): { hour: number; minute: number } {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new RangeError('Timetable times must use valid HH:mm values.');
  }

  const [hour, minute] = value.split(':').map(Number);
  return { hour, minute };
}

function validateDuration(value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > 1440) {
    throw new RangeError('Lesson duration must be a whole number from 1 to 1440 minutes.');
  }
}

/**
 * Calculates the next occurrence strictly after `now`.
 *
 * Duration precedence:
 * 1. Entry duration override
 * 2. Explicit endTime
 * 3. Timetable general duration
 * 4. 180-minute default
 */
export function calculateNextTimetableOccurrence(
  entry: TimetableOccurrenceEntry,
  timezone: string,
  now: Date = new Date(),
  generalDurationMinutes = 180
): TimetableOccurrence {
  if (!Number.isFinite(now.getTime())) {
    throw new RangeError('A valid current date is required.');
  }

  if (!Number.isInteger(entry.dayOfWeek) || entry.dayOfWeek < 0 || entry.dayOfWeek > 6) {
    throw new RangeError('dayOfWeek must be an integer from 0 to 6.');
  }

  const start = parseTime(entry.startTime);
  const format = formatter(timezone);
  const today = localParts(now, format);

  const todayWeekday = new Date(
    Date.UTC(today.year, today.month - 1, today.day)
  ).getUTCDay();

  let daysUntil = (entry.dayOfWeek - todayWeekday + 7) % 7;
  let startLocalDate = addLocalDays(today, daysUntil);

  let startLocal: LocalDateTime = {
    ...startLocalDate,
    hour: start.hour,
    minute: start.minute,
    second: 0,
  };

  let startAt = localDateTimeToUtc(startLocal, timezone, format);

  if (startAt.getTime() <= now.getTime()) {
    daysUntil += 7;
    startLocalDate = addLocalDays(today, daysUntil);
    startLocal = {
      ...startLocalDate,
      hour: start.hour,
      minute: start.minute,
      second: 0,
    };
    startAt = localDateTimeToUtc(startLocal, timezone, format);
  }

  let endAt: Date;

  if (entry.durationMinutes !== undefined) {
    validateDuration(entry.durationMinutes);
    endAt = new Date(startAt.getTime() + entry.durationMinutes * 60_000);
  } else if (entry.endTime !== undefined && entry.endTime !== '') {
    const end = parseTime(entry.endTime);

    if (entry.endTime === entry.startTime) {
      throw new RangeError('Lesson start and end times cannot be equal.');
    }

    const overnight =
      end.hour * 60 + end.minute < start.hour * 60 + start.minute;

    const endLocalDate = addLocalDays(startLocalDate, overnight ? 1 : 0);

    endAt = localDateTimeToUtc(
      {
        ...endLocalDate,
        hour: end.hour,
        minute: end.minute,
        second: 0,
      },
      timezone,
      format
    );
  } else {
    const duration = generalDurationMinutes ?? 180;
    validateDuration(duration);
    endAt = new Date(startAt.getTime() + duration * 60_000);
  }

  if (endAt.getTime() <= startAt.getTime()) {
    throw new RangeError('Lesson end must occur after its start.');
  }

  return {
    localDateKey: localDateKey(startLocalDate),
    startAt,
    endAt,
  };
}

/**
 * Calculates one date-specific exam occurrence in the timetable timezone.
 * Unlike class/study occurrences, an exam is never advanced to another week.
 */
export function calculateExamTimetableOccurrence(
  entry: {
    examDate: string;
    startTime: string;
    durationMinutes: number;
  },
  timezone: string
): TimetableOccurrence {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.examDate)) {
    throw new RangeError('Exam dates must use YYYY-MM-DD format.');
  }

  const [year, month, day] = entry.examDate.split('-').map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));

  if (
    year < 1000 ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new RangeError('Exam date is not a valid calendar date.');
  }

  const start = parseTime(entry.startTime);
  validateDuration(entry.durationMinutes);

  const format = formatter(timezone);
  const startAt = localDateTimeToUtc(
    {
      year,
      month,
      day,
      hour: start.hour,
      minute: start.minute,
      second: 0,
    },
    timezone,
    format
  );

  const endAt = new Date(
    startAt.getTime() + entry.durationMinutes * 60_000
  );

  return {
    localDateKey: entry.examDate,
    startAt,
    endAt,
  };
}

/**
 * Converts an academic calendar date and local reminder time to UTC.
 * Academic dates remain date-only strings; timezone conversion happens
 * only when calculating the scheduled reminder instant.
 */
export function academicDateReminderToUtc(
  dateKey: string,
  timezone: string,
  hour = 9,
  minute = 0
): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw new RangeError('Academic dates must use YYYY-MM-DD format.');
  }

  const [year, month, day] = dateKey.split('-').map(Number);

  if (year < 1000) {
    throw new RangeError('Academic date year must be at least 1000.');
  }

  const check = new Date(Date.UTC(year, month - 1, day));

  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new RangeError('Academic date is not a valid calendar date.');
  }

  if (
    !Number.isInteger(hour) ||
    hour < 0 ||
    hour > 23 ||
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute > 59
  ) {
    throw new RangeError('Reminder time must be a valid local time.');
  }

  const format = formatter(timezone);

  return localDateTimeToUtc(
    { year, month, day, hour, minute, second: 0 },
    timezone,
    format
  );
}
