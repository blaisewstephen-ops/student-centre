import { startWorkerLoop } from './worker-lifecycle';
import { AcademicCalendar } from '../models/AcademicCalendar';
import { AcademicCalendarDelivery } from '../models/AcademicCalendarDelivery';

const BATCH_LIMIT = 200;
const POLL_INTERVAL_MS = 60_000;
let workerStarted = false;
let stopWorker: (() => Promise<void>) | null = null;

let lastProcessedId: any = null;
let running = false;

type CampaignHistoryEntry = {
  field?: string;
  cycleKey?: string;
  date?: string;
  yearOfStudy?: string;
  isFinalSemester?: boolean;
  archivedAt?: Date;
};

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

        try {
          await AcademicCalendarDelivery.create({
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
            status: 'pending',
          });

          createdCount += 1;
        } catch (error: any) {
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

  stopWorker = startWorkerLoop(reconcileAcademicCalendarHistory, POLL_INTERVAL_MS, 'AcademicCampaignReconciliation');
}

export async function stopAcademicCampaignReconciliationWorker(): Promise<void> {
  if (!stopWorker) return;

  const stop = stopWorker;
  stopWorker = null;
  await stop();
  workerStarted = false;
}
