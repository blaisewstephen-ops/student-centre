import { CallInvitation } from '../models/CallInvitation';

const INTERVAL_MS = 30 * 1000;

let workerStarted = false;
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

  console.log('[Call Worker] Starting invitation expiry monitor.');

  // Recover invitations that expired while the server was offline.
  void runCallInvitationExpirySweep();

  setInterval(() => {
    void runCallInvitationExpirySweep();
  }, INTERVAL_MS);
}
