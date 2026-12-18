import { startWorkerLoop } from './worker-lifecycle';
import { AcademicCalendar } from '../models/AcademicCalendar';
import { AcademicProfile } from '../models/AcademicProfile';
import {
  acquireWorkerOwnership,
  releaseWorkerOwnership,
  renewWorkerOwnership,
  type WorkerOwnershipToken,
} from '../services/worker-ownership.service';
import { runWithWorkerOwnershipFence, WorkerOwnershipLostError } from '../services/worker-ownership-fence.service';
import { NODE_WORKER_OWNER_ID } from './worker-runtime-identity';

const POLL_INTERVAL_MS = 60_000;
const BATCH_LIMIT = 200;

let workerStarted = false;
let stopWorker: (() => Promise<void>) | null = null;
let running = false;
let lastProcessedId: any = null;
let ownershipToken: WorkerOwnershipToken | null = null;

const OWNERSHIP_LEASE_MS = 90_000;
const WORKER_NAME = 'academic-calendar-lifecycle';

async function obtainOwnership(): Promise<WorkerOwnershipToken | null> {
  if (ownershipToken) {
    const renewed = await renewWorkerOwnership(ownershipToken, OWNERSHIP_LEASE_MS);
    if (renewed) {
      ownershipToken = renewed;
      return renewed;
    }
    ownershipToken = null;
  }

  ownershipToken = await acquireWorkerOwnership({
    workerName: WORKER_NAME,
    ownerType: 'node',
    ownerId: NODE_WORKER_OWNER_ID,
    leaseDurationMs: OWNERSHIP_LEASE_MS,
  });

  return ownershipToken;
}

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

function subtractCalendarDays(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day - days));

  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

async function archiveCompletedAcademicPeriod(
  calendar: any,
  academicYear: string,
  semester: number,
  now: Date,
  session?: import('mongoose').ClientSession,
): Promise<boolean> {
  if (!calendar.user) return true;

  let profileQuery: any = AcademicProfile.findOne({ user: calendar.user });
  if (session) profileQuery = profileQuery.session(session);
  const profile: any = await profileQuery;
  if (!profile) return true;

  const yearOfStudy = String(profile.yearOfStudy || '').trim();
  if (!yearOfStudy) return true;

  const periodKey = `${academicYear}|${yearOfStudy}|S${semester}`;
  const mainUnits = [...(profile.mainUnits || [])];
  const commonUnits = [...(profile.commonUnits || [])];
  const otherUnits = [...(profile.otherUnits || [])];

  // Do not create empty history entries.
  if (mainUnits.length + commonUnits.length + otherUnits.length === 0) return true;

  // A retry must never archive the same academic period twice.
  if ((profile.academicHistory || []).some(
    (entry: any) => entry.periodKey === periodKey
  )) {
    return true;
  }

  const unitDetails = (profile.unitDetails || []).map((detail: any) => ({
    category: detail.category,
    unit: detail.unit,
    ...(detail.fullName ? { fullName: detail.fullName } : {}),
    ...(detail.code ? { code: detail.code } : {}),
  }));

  const snapshot = {
    periodKey,
    academicYear,
    yearOfStudy,
    semester,
    archivedAt: now,
    mainUnits,
    commonUnits,
    otherUnits,
    unitDetails,
  };

  // Compare-and-set using the Mongoose version key. If the profile changed
  // after it was read, this update does nothing and the next worker sweep
  // can safely re-read the latest profile.
  const result = await AcademicProfile.updateOne(
    {
      _id: profile._id,
      __v: profile.__v ?? 0,
      'academicHistory.periodKey': { $ne: periodKey },
    },
    {
      $push: { academicHistory: snapshot },
      $set: {
        mainUnits: [],
        commonUnits: [],
        otherUnits: [],
        unitDetails: [],
        activeUnit: '',
      },
      $inc: { __v: 1 },
    },
    session ? { session } : undefined,
  );

  if (result.modifiedCount === 1) {
    console.log(
      '[AcademicCalendarLifecycle] Course units archived:',
      calendar._id.toString(),
      periodKey,
    );
  }

  // A failed compare-and-set means the profile changed after it was read.
  // Do not advance the calendar until a later sweep can archive the latest profile.
  return result.modifiedCount === 1;
}

function nextAcademicYear(year: string): string | null {
  const match = /^(\d{4})\/(\d{4})$/.exec(year);
  if (!match) return null;

  const start = Number(match[1]);
  const end = Number(match[2]);

  if (end !== start + 1 || start >= 9998) return null;

  return `${start + 1}/${start + 2}`;
}

async function getYearOfStudySnapshot(
  calendar: any,
  session?: import('mongoose').ClientSession,
): Promise<string | undefined> {
  if (!calendar.user) return undefined;

  try {
    let profileQuery: any = AcademicProfile.findOne({ user: calendar.user });
    if (session) profileQuery = profileQuery.session(session);
    const profile: any = await profileQuery;
    const value = String(profile?.yearOfStudy || '').trim();
    return value && value.length <= 30 ? value : undefined;
  } catch (error: any) {
    // A failed read inside the ownership transaction must abort the
    // transaction rather than silently committing without its snapshot.
    if (session) throw error;

    console.error(
      '[AcademicCalendarLifecycle] Could not capture year-of-study snapshot:',
      calendar._id.toString(),
      error?.message || error,
    );
    return undefined;
  }
}

export async function transitionCalendar(
  calendar: any,
  now: Date,
  session?: import('mongoose').ClientSession,
): Promise<void> {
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
    const yearOfStudy = await getYearOfStudySnapshot(calendar, session);

    const historyEntry = {
      field: 'currentSemesterEndDate',
      cycleKey,
      date: calendar.currentSemesterEndDate,
      ...(calendar.currentSemesterEndDateSource
        ? { source: calendar.currentSemesterEndDateSource }
        : {}),
      ...(yearOfStudy ? { yearOfStudy } : {}),
      isFinalSemester: semester === calendar.semestersPerYear,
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
      session ? { session } : undefined,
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

  // Archive only inside the seven local calendar days before the next
  // semester/year begins. Never clear units after the new period starts.
  const cutoffDate = subtractCalendarDays(date, 7);
  if (today >= cutoffDate) {
    const archived = await archiveCompletedAcademicPeriod(
      calendar,
      year,
      completed,
      now,
      session,
    );

    if (!archived && today >= date) {
      console.warn(
        '[AcademicCalendarLifecycle] Course-unit archival conflicted; postponing semester start:',
        calendar._id.toString(),
      );
      return;
    }
  }

  if (today < date) return;

  const yearOfStudy = await getYearOfStudySnapshot(calendar, session);

  const historyEntry = {
    field,
    cycleKey,
    date,
    ...(source ? { source } : {}),
    ...(yearOfStudy ? { yearOfStudy } : {}),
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
    session ? { session } : undefined,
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
    const token = await obtainOwnership();
    if (!token) {
      lastProcessedId = null;
      return;
    }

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
      lastProcessedId = null;
      return;
    }

    lastProcessedId = calendars[calendars.length - 1]._id;
    const now = new Date();

    for (const calendar of calendars) {
      try {
        const currentToken = await obtainOwnership();
        if (!currentToken) {
          lastProcessedId = null;
          break;
        }

        await runWithWorkerOwnershipFence(currentToken, async (session: import('mongoose').ClientSession) => {
          await transitionCalendar(calendar, now, session);
        });
      } catch (error: any) {
        if (error instanceof WorkerOwnershipLostError) {
          ownershipToken = null;
          lastProcessedId = null;
          console.warn(
            '[AcademicCalendarLifecycle] Ownership lost; stopping this batch.',
          );
          break;
        }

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

  stopWorker = startWorkerLoop(processAcademicCalendarTransitions, POLL_INTERVAL_MS, 'AcademicCalendarLifecycle');
}

export async function stopAcademicCalendarLifecycleWorker(): Promise<void> {
  if (!stopWorker) return;

  const stop = stopWorker;
  stopWorker = null;
  await stop();

  const token = ownershipToken;
  ownershipToken = null;

  if (token) {
    try {
      await releaseWorkerOwnership(token);
    } catch (error: any) {
      console.error(
        '[AcademicCalendarLifecycle] Ownership release failed:',
        error?.message || error,
      );
    }
  }

  lastProcessedId = null;
  workerStarted = false;
}
