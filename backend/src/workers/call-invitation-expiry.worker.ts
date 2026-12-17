import { startWorkerLoop } from './worker-lifecycle';
import { CallInvitation } from '../models/CallInvitation';

const INTERVAL_MS = 30 * 1000;

let workerStarted = false;
let stopWorker: (() => Promise<void>) | null = null;
let sweepRunning = false;

export async function runCallInvitationExpirySweep(): Promise<void> {
  if (sweepRunning) return;

  sweepRunning = true;

  try {
    const now = new Date();

    const result = await CallInvitation.updateMany(
      {
        status: 'ringing',
        expiresAt: { $lte: now },
      },
      {
        $set: {
          status: 'expired',
          endedAt: now,
        },
        $unset: {
          activePairKey: 1,
        },
      }
    );

    if (result.modifiedCount > 0) {
      console.log(
        `[Call Worker] Expired ${result.modifiedCount} unanswered invitation(s).`
      );
    }
  } catch (error) {
    console.error('[Call Worker] Invitation expiry sweep failed:', error);
  } finally {
    sweepRunning = false;
  }
}

export function startCallInvitationExpiryWorker(): void {
  if (workerStarted) return;

  workerStarted = true;
  console.log('[Call Worker] Worker started.');

  stopWorker = startWorkerLoop(runCallInvitationExpirySweep, INTERVAL_MS, 'Call Worker');
}

export async function stopCallInvitationExpiryWorker(): Promise<void> {
  if (!stopWorker) return;

  const stop = stopWorker;
  stopWorker = null;
  await stop();
  workerStarted = false;
}
