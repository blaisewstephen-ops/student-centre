import { startWorkerLoop } from './worker-lifecycle';
import { CallInvitation } from '../models/CallInvitation';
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

const INTERVAL_MS = 30 * 1000;
const OWNERSHIP_LEASE_MS = 90 * 1000;
const WORKER_NAME = 'call-invitation-expiry';

let workerStarted = false;
let stopWorker: (() => Promise<void>) | null = null;
let sweepRunning = false;
let ownershipToken: WorkerOwnershipToken | null = null;

async function obtainOwnership(): Promise<WorkerOwnershipToken | null> {
  if (ownershipToken) {
    const renewed = await renewWorkerOwnership(
      ownershipToken,
      OWNERSHIP_LEASE_MS
    );

    ownershipToken = renewed;
    return renewed;
  }

  ownershipToken = await acquireWorkerOwnership({
    workerName: WORKER_NAME,
    ownerType: 'node',
    ownerId: NODE_WORKER_OWNER_ID,
    leaseDurationMs: OWNERSHIP_LEASE_MS,
  });

  return ownershipToken;
}

export async function runCallInvitationExpirySweep(): Promise<void> {
  if (sweepRunning) return;

  sweepRunning = true;

  try {
    const token = await obtainOwnership();

    // Never process invitations without a current ownership lease.
    if (!token) return;

    const now = new Date();

    const result = await runWithWorkerOwnershipFence(token, async (session) => {
      return CallInvitation.updateMany(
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
        },
        { session }
      );
    });

    if (result.modifiedCount > 0) {
      console.log(
        `[Call Worker] Expired ${result.modifiedCount} unanswered invitation(s).`
      );
    }
  } catch (error) {
    if (error instanceof WorkerOwnershipLostError) {
      ownershipToken = null;
    }

    console.error('[Call Worker] Invitation expiry sweep failed:', error);
  } finally {
    sweepRunning = false;
  }
}

export function startCallInvitationExpiryWorker(): void {
  if (workerStarted) return;

  workerStarted = true;
  console.log('[Call Worker] Worker started.');

  stopWorker = startWorkerLoop(
    runCallInvitationExpirySweep,
    INTERVAL_MS,
    'Call Worker'
  );
}

export async function stopCallInvitationExpiryWorker(): Promise<void> {
  if (!stopWorker) return;

  const stop = stopWorker;
  stopWorker = null;

  try {
    // Wait for any active fenced sweep before releasing its ownership.
    await stop();

    if (ownershipToken) {
      await releaseWorkerOwnership(ownershipToken);
    }
  } finally {
    ownershipToken = null;
    workerStarted = false;
  }
}
