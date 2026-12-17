import { startWorkerLoop } from './worker-lifecycle';
import { AcademicCalendarDelivery } from '../models/AcademicCalendarDelivery';
import { Notification } from '../models/Notification';
import { sendExpoAcademicCalendarPushToUser } from '../utils/push';

const POLL_INTERVAL_MS = 10_000;
const LEASE_MS = 60_000;
const MAX_ATTEMPTS = 5;
const RETRY_DELAY_MS = 15_000;
const BATCH_LIMIT = 50;

let running = false;
let workerStarted = false;
let stopWorker: (() => Promise<void>) | null = null;

type CampaignType = 'semester_completion' | 'semester_commencement';

function ordinal(value: number): string | null {
  return ({
    1: 'first',
    2: 'second',
    3: 'third',
    4: 'fourth',
  } as Record<number, string>)[value] || null;
}

function studyYearLabel(value: string): string {
  const match = value.trim().match(/^Year ([1-6])$/i);

  if (match) {
    const year = Number(match[1]);
    const words: Record<number, string> = {
      1: 'first year',
      2: 'second year',
      3: 'third year',
      4: 'fourth year',
      5: 'fifth year',
      6: 'sixth year',
    };
    return words[year];
  }

  return value.trim().toLowerCase() === 'other'
    ? 'your academic year'
    : value.trim();
}

export function buildAcademicCampaignContent(delivery: any): {
  campaignType: CampaignType;
  content: string;
  title: string;
} | null {
  const semester = ordinal(Number(delivery.semesterNumber));
  const yearOfStudy = String(delivery.yearOfStudy || '').trim();
  const academicYear = String(delivery.academicYear || '').trim();

  if (!semester || !yearOfStudy || !academicYear) return null;

  if (delivery.taskType === 'semester_completion_campaign') {
    return {
      campaignType: 'semester_completion',
      title: 'Semester Completed!',
      content: `Congratulations on completing the ${semester} semester of ${
        studyYearLabel(yearOfStudy) === 'your academic year'
          ? 'your academic year'
          : `the ${studyYearLabel(yearOfStudy)}`
      }.`,
    };
  }

  if (delivery.taskType === 'semester_commencement_campaign') {
    return {
      campaignType: 'semester_commencement',
      title: 'A New Semester Begins!',
      content: `Welcome back! The ${semester} semester of the ${academicYear} academic year begins today.`,
    };
  }

  return null;
}

export async function processOneDueAcademicCampaign(): Promise<boolean> {
  const now = new Date();
  const claimedLeaseUntil = new Date(now.getTime() + LEASE_MS);

  const delivery = await AcademicCalendarDelivery.findOneAndUpdate(
    {
      taskType: {
        $in: [
          'semester_completion_campaign',
          'semester_commencement_campaign',
        ],
      },
      $or: [
        { status: 'pending', scheduledFor: { $lte: now } },
        { status: 'processing', leaseUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        status: 'processing',
        leaseUntil: claimedLeaseUntil,
      },
      $inc: { attempts: 1 },
    },
    {
      new: true,
      sort: { scheduledFor: 1 },
    }
  );

  if (!delivery) return false;

  const claimFilter = {
    _id: delivery._id,
    status: 'processing' as const,
    leaseUntil: claimedLeaseUntil,
  };

  try {
    const campaign = buildAcademicCampaignContent(delivery);

    if (!campaign) {
      await AcademicCalendarDelivery.updateOne(
        claimFilter,
        {
          $set: {
            status: 'failed',
            lastError: 'Invalid academic campaign metadata.',
          },
          $unset: { leaseUntil: 1 },
        }
      );
      return true;
    }

    const recipientId = delivery.recipient.toString();
    const academicPeriodKey = String(delivery.dedupeKey).split(':').slice(-1)[0];

    if (!academicPeriodKey) {
      throw new Error('Academic period key is missing.');
    }

    let notificationId = delivery.notificationId?.toString();

    if (!notificationId) {
      let notification: any;

      try {
        notification = await Notification.create({
          recipient: delivery.recipient,
          type: 'academic_calendar',
          content: campaign.content,
          academicCampaignType: campaign.campaignType,
          academicYear: delivery.academicYear,
          semesterNumber: delivery.semesterNumber,
          yearOfStudy: delivery.yearOfStudy,
          ...(typeof delivery.isFinalSemester === 'boolean'
            ? { isFinalSemester: delivery.isFinalSemester }
            : {}),
          academicPeriodKey,
          dedupeKey: delivery.dedupeKey,
        });
      } catch (error: any) {
        if (error?.code !== 11000) throw error;

        notification = await Notification.findOne({
          dedupeKey: delivery.dedupeKey,
          recipient: delivery.recipient,
          type: 'academic_calendar',
          academicCampaignType: campaign.campaignType,
          academicYear: delivery.academicYear,
          semesterNumber: delivery.semesterNumber,
          yearOfStudy: delivery.yearOfStudy,
          academicPeriodKey,
        });
      }

      if (!notification?._id) {
        throw new Error('Could not recover the campaign notification ID.');
      }

      notificationId = notification._id.toString();

      const savedNotification = await AcademicCalendarDelivery.updateOne(
        claimFilter,
        {
          $set: {
            notificationId: notification._id,
            notificationCreatedAt: new Date(),
          },
        }
      );

      if (savedNotification.modifiedCount !== 1) return true;
    }

    if (!notificationId) {
      throw new Error('Campaign notification ID is unavailable.');
    }

    if (!delivery.pushCompletedAt) {
      const pushAttempt = await AcademicCalendarDelivery.updateOne(
        claimFilter,
        { $inc: { pushAttempts: 1 } }
      );

      if (pushAttempt.modifiedCount !== 1) return true;

      const pushAccepted = await sendExpoAcademicCalendarPushToUser(
        recipientId,
        campaign.content,
        campaign.title,
        {
          type: 'academic_calendar',
          academicCampaign: 'true',
          campaignType: campaign.campaignType,
          notificationId,
          academicPeriodKey,
        }
      );

      const pushSaved = await AcademicCalendarDelivery.updateOne(
        claimFilter,
        {
          $set: {
            pushCompletedAt: new Date(),
            pushOutcome: pushAccepted ? 'accepted' : 'no_tokens',
          },
          $unset: { pushLastError: 1 },
        }
      );

      if (pushSaved.modifiedCount !== 1) return true;
    }

    await AcademicCalendarDelivery.updateOne(
      claimFilter,
      {
        $set: {
          status: 'sent',
          sentAt: new Date(),
        },
        $unset: { leaseUntil: 1, lastError: 1 },
      }
    );
  } catch (error: any) {
    const message = String(
      error?.message || error || 'Unknown academic campaign error'
    ).slice(0, 500);

    if (delivery.attempts >= MAX_ATTEMPTS) {
      await AcademicCalendarDelivery.updateOne(
        claimFilter,
        {
          $set: {
            status: 'failed',
            lastError: message,
            pushLastError: message,
          },
          $unset: { leaseUntil: 1 },
        }
      );
    } else {
      await AcademicCalendarDelivery.updateOne(
        claimFilter,
        {
          $set: {
            status: 'pending',
            scheduledFor: new Date(Date.now() + RETRY_DELAY_MS),
            lastError: message,
            pushLastError: message,
          },
          $unset: { leaseUntil: 1 },
        }
      );
    }

    console.error('[AcademicCampaignDelivery] Delivery failed:', message);
  }

  return true;
}

export async function processDueAcademicCampaigns(): Promise<void> {
  if (running) return;
  running = true;

  try {
    for (let count = 0; count < BATCH_LIMIT; count += 1) {
      const processed = await processOneDueAcademicCampaign();
      if (!processed) break;
    }
  } catch (error: any) {
    console.error(
      '[AcademicCampaignDelivery] Worker cycle failed:',
      error?.message || error
    );
  } finally {
    running = false;
  }
}

export function startAcademicCampaignDeliveryWorker(): void {
  if (workerStarted) return;

  workerStarted = true;
  console.log('[AcademicCampaignDelivery] Worker started.');

  stopWorker = startWorkerLoop(processDueAcademicCampaigns, POLL_INTERVAL_MS, 'AcademicCampaignDelivery');
}

export async function stopAcademicCampaignDeliveryWorker(): Promise<void> {
  if (!stopWorker) return;

  const stop = stopWorker;
  stopWorker = null;
  await stop();
  workerStarted = false;
}
