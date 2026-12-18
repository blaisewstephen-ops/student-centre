import { startWorkerLoop } from './worker-lifecycle';
import { AcademicCalendar } from '../models/AcademicCalendar';
import { AcademicCalendarDelivery } from '../models/AcademicCalendarDelivery';
import {
  acquireWorkerOwnership,
  releaseWorkerOwnership,
  renewWorkerOwnership,
  type WorkerOwnershipToken,
} from '../services/worker-ownership.service';
import {
  runWithWorkerOwnershipFence,
  WorkerOwnershipLostError,
} from '../services/worker-ownership-fence.service';
import { NODE_WORKER_OWNER_ID } from './worker-runtime-identity';

const BATCH_LIMIT = 200;
const POLL_INTERVAL_MS = 60_000;
const OWNERSHIP_LEASE_MS = 90_000;
const WORKER_NAME = 'academic-campaign-reconciliation';

let workerStarted = false;
let stopWorker: (() => Promise<void>) | null = null;
let lastProcessedId: any = null;
let running = false;
let ownershipToken: WorkerOwnershipToken | null = null;

type CampaignHistoryEntry = {
  field?: string;
  cycleKey?: string;
  date?: string;
  yearOfStudy?: string;
  isFinalSemester?: boolean;
  archivedAt?: Date;
};

async function obtainOwnership(): Promise<WorkerOwnershipToken | null> {
  if (ownershipToken) {
    ownershipToken = await renewWorkerOwnership(
      ownershipToken,
      OWNERSHIP_LEASE_MS
    );
    return ownershipToken;
  }

  ownershipToken = await acquireWorkerOwnership({
    workerName: WORKER_NAME,
    ownerType: 'node',
    ownerId: NODE_WORKER_OWNER_ID,
    leaseDurationMs: OWNERSHIP_LEASE_MS,
  });

  return ownershipToken;
}

export function parseCampaignHistoryEntry(entry: CampaignHistoryEntry) {
  const yearOfStudy = String(entry.yearOfStudy || '').trim();
  const cycleKey = String(entry.cycleKey || '');
  const targetDate = String(entry.date || '');

  if (!yearOfStudy || yearOfStudy.length > 30) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) return null;

  const date = new Date(`${targetDate}T00:00:00.000Z`);
  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== targetDate
  ) return null;

  const archivedAt = entry.archivedAt
    ? new Date(entry.archivedAt)
    : null;

  if (!archivedAt || Number.isNaN(archivedAt.getTime())) return null;

  let campaignType: 'semester_completion_campaign' |
    'semester_commencement_campaign';
  let academicYear: string;
  let semesterNumber: number;

  if (entry.field === 'currentSemesterEndDate') {
    const match = cycleKey.match(/^(\d{4}\/\d{4})-S([1-4])$/);
    if (!match) return null;

    campaignType = 'semester_completion_campaign';
    academicYear = match[1];
    semesterNumber = Number(match[2]);
  } else if (entry.field === 'nextSemesterStartDate') {
    const match = cycleKey.match(/^(\d{4}\/\d{4})-S([1-4])$/);
    if (!match) return null;

    campaignType = 'semester_commencement_campaign';
    academicYear = match[1];
    semesterNumber = Number(match[2]);
  } else if (entry.field === 'academicYearStartDate') {
    const match = cycleKey.match(/^(\d{4}\/\d{4})-YEAR_START$/);
    if (!match) return null;

    campaignType = 'semester_commencement_campaign';
    academicYear = match[1];
    semesterNumber = 1;
  } else {
    return null;
  }

  const [startYear, endYear] = academicYear.split('/').map(Number);
  if (endYear !== startYear + 1) return null;

  return {
    campaignType,
    academicYear,
    semesterNumber,
    yearOfStudy,
    targetField: entry.field as
      | 'currentSemesterEndDate'
      | 'nextSemesterStartDate'
      | 'academicYearStartDate',
    targetDate,
    scheduledFor: archivedAt,
    cycleKey,
    ...(entry.field === 'currentSemesterEndDate' &&
      typeof entry.isFinalSemester === 'boolean'
      ? { isFinalSemester: entry.isFinalSemester }
      : {}),
  };
}

export async function reconcileAcademicCalendarHistory(): Promise<number> {
  if (running) return 0;
  running = true;

  let createdCount = 0;

  try {
    const token = await obtainOwnership();

    // Do not scan or write unless this process currently owns the worker.
    if (!token) return 0;

    const query: Record<string, unknown> = {
      dateHistory: {
        $elemMatch: {
          yearOfStudy: { $exists: true, $nin: ['', null] },
          archivedAt: { $exists: true },
        },
      },
    };

    if (lastProcessedId) {
      query._id = { $gt: lastProcessedId };
    }

    const calendars = await AcademicCalendar.find(query)
      .sort({ _id: 1 })
      .limit(BATCH_LIMIT);

    if (calendars.length === 0) {
      lastProcessedId = null;
      return 0;
    }

    lastProcessedId = calendars[calendars.length - 1]._id;

    for (const calendar of calendars) {
      const recipient = calendar.user;
      if (!recipient) continue;

      for (const rawEntry of calendar.dateHistory || []) {
        const campaign = parseCampaignHistoryEntry(rawEntry);
        if (!campaign) continue;

        const dedupeKey = [
          'academic-campaign',
          recipient.toString(),
          campaign.campaignType,
          campaign.cycleKey,
        ].join(':');

        const delivery = {
          recipient,
          calendar: calendar._id,
          taskType: campaign.campaignType,
          targetField: campaign.targetField,
          targetDate: campaign.targetDate,
          scheduledFor: campaign.scheduledFor,
          dedupeKey,
          academicYear: campaign.academicYear,
          semesterNumber: campaign.semesterNumber,
          yearOfStudy: campaign.yearOfStudy,
          ...(typeof campaign.isFinalSemester === 'boolean'
            ? { isFinalSemester: campaign.isFinalSemester }
            : {}),
          status: 'pending' as const,
        };

        try {
          await runWithWorkerOwnershipFence(token, async (session) => {
            await AcademicCalendarDelivery.create(
              [delivery],
              { session }
            );
          });

          createdCount += 1;
        } catch (error: any) {
          if (error instanceof WorkerOwnershipLostError) {
            ownershipToken = null;
            lastProcessedId = null;
            console.warn(
              '[AcademicCampaignReconciliation] Ownership lost; stopping this batch.'
            );
            return createdCount;
          }

          if (error?.code === 11000) continue;

          console.error(
            '[AcademicCampaignReconciliation] Delivery creation failed:',
            calendar._id.toString(),
            campaign.cycleKey,
            error?.message || error,
          );
        }
      }
    }
  } catch (error: any) {
    if (error instanceof WorkerOwnershipLostError) {
      ownershipToken = null;
      lastProcessedId = null;
    }

    console.error(
      '[AcademicCampaignReconciliation] Reconciliation failed:',
      error?.message || error,
    );
  } finally {
    running = false;
  }

  return createdCount;
}

export function startAcademicCampaignReconciliationWorker(): void {
  if (workerStarted) return;

  workerStarted = true;
  console.log('[AcademicCampaignReconciliation] Worker started.');

  stopWorker = startWorkerLoop(
    reconcileAcademicCalendarHistory,
    POLL_INTERVAL_MS,
    'AcademicCampaignReconciliation'
  );
}

export async function stopAcademicCampaignReconciliationWorker(): Promise<void> {
  if (!stopWorker) return;

  const stop = stopWorker;
  stopWorker = null;

  try {
    // The loop waits for its active reconciliation before ownership is released.
    await stop();

    if (ownershipToken) {
      await releaseWorkerOwnership(ownershipToken);
    }
  } finally {
    ownershipToken = null;
    lastProcessedId = null;
    workerStarted = false;
  }
}
