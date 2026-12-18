import { startWorkerLoop } from './worker-lifecycle';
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
import {
  notifyEligibleElectionStudents,
  notifyElectionWinner,
} from '../utils/election-notifications';
import { Election } from '../models/Election';
import {
  closeRegistrationAndOpenVoting,
  finalizeStudentElection,
} from '../services/election.service';

const INTERVAL_MS = 30 * 1000;
const OWNERSHIP_LEASE_MS = 90 * 1000;
const WORKER_NAME = 'election-deadline';

let workerStarted = false;
let stopWorker: (() => Promise<void>) | null = null;
let sweepRunning = false;
let ownershipToken: WorkerOwnershipToken | null = null;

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

async function runFenced<T>(
  operation: (session: import('mongoose').ClientSession) => Promise<T>
): Promise<T | null> {
  const token = await obtainOwnership();
  if (!token) return null;
  return runWithWorkerOwnershipFence(token, operation);
}

function handleOwnershipLoss(error: unknown): boolean {
  if (!(error instanceof WorkerOwnershipLostError)) return false;

  ownershipToken = null;
  console.warn('[Election Worker] Ownership lost; stopping this sweep.');
  return true;
}

export async function runElectionDeadlineSweep(): Promise<void> {
  if (sweepRunning) return;

  sweepRunning = true;

  try {
    if (!(await obtainOwnership())) return;

    const now = new Date();

    try {
      const expiredRegistrations = await Election.find({
        status: 'registration',
        registrationEndsAt: { $lte: now },
      }).select('_id');

      for (const election of expiredRegistrations) {
        if (!ownershipToken) return;

        try {
          const updated = await runFenced((session) =>
            closeRegistrationAndOpenVoting(
              election._id.toString(),
              session
            )
          );

          if (!updated) return;

          const positionLabel =
            updated.position === 'class_representative'
              ? 'Class Representative'
              : 'Assistant Class Representative';

          if (updated.status === 'voting') {
            await notifyEligibleElectionStudents(
              updated._id.toString(),
              'election_voting',
              `Voting is now open for ${positionLabel} in ${updated.unit}. You have 48 hours to cast your vote.`,
              { pushTitle: 'Student leadership voting is open' }
            );
          } else if (updated.status === 'no_winner') {
            await notifyEligibleElectionStudents(
              updated._id.toString(),
              'election_result',
              `The ${positionLabel} election in ${updated.unit} could not proceed because no eligible verified students were found. A fresh election can be started when eligible students are available.`,
              { pushTitle: 'Election could not proceed' }
            );
          }

          console.log(
            `[Election Worker] Registration processed: ${election._id}`
          );
        } catch (error) {
          if (handleOwnershipLoss(error)) return;
          console.error(
            `[Election Worker] Registration transition failed: ${election._id}`,
            error
          );
        }
      }
    } catch (error) {
      if (handleOwnershipLoss(error)) return;
      console.error('[Election Worker] Registration scan failed:', error);
    }

    if (!ownershipToken) return;

    try {
      const expiredVoting = await Election.find({
        status: { $in: ['voting', 'lecturer_pending', 'admin_review'] },
        votingStartedAt: { $exists: true },
        votingEndsAt: { $exists: true, $lte: now },
      }).select('_id');

      for (const election of expiredVoting) {
        if (!ownershipToken) return;

        try {
          const updated = await runFenced((session) =>
            finalizeStudentElection(election._id.toString(), session)
          );

          if (!updated) return;

          if (updated.status === 'no_winner') {
            const positionLabel =
              updated.position === 'class_representative'
                ? 'Class Representative'
                : 'Assistant Class Representative';

            await notifyEligibleElectionStudents(
              updated._id.toString(),
              'election_result',
              `The ${positionLabel} election in ${updated.unit} has ended without a declared winner. The position is available for a fresh election.`,
              { pushTitle: 'Student election results' }
            );
          }

          console.log(
            `[Election Worker] Voting result processed: ${election._id}`
          );
        } catch (error) {
          if (handleOwnershipLoss(error)) return;
          console.error(
            `[Election Worker] Voting finalization failed: ${election._id}`,
            error
          );
        }
      }
    } catch (error) {
      if (handleOwnershipLoss(error)) return;
      console.error('[Election Worker] Voting scan failed:', error);
    }

    if (!ownershipToken) return;

    try {
      const completedElections = await Election.find({
        status: 'completed',
        winningCandidate: { $exists: true, $ne: null },
        winnerNotificationsSentAt: { $exists: false },
      })
        .select('_id unit position winningCandidate winnerNotificationsSentAt')
        .populate('winningCandidate', 'displayName username avatarUrl');

      for (const election of completedElections) {
        if (!ownershipToken) return;

        try {
          const winner = election.winningCandidate as unknown as {
            _id?: { toString(): string };
            displayName?: string;
            username?: string;
          } | null;

          if (!winner?._id) {
            throw new Error('Completed election has no populated winner.');
          }

          const winnerId = winner._id.toString();
          const winnerName =
            winner.displayName?.trim() ||
            winner.username?.trim() ||
            'Your classmate';

          const positionLabel =
            election.position === 'class_representative'
              ? 'Class Representative'
              : 'Assistant Class Representative';

          const privateMessage =
            `Congratulations ${winnerName} on your victory as ${positionLabel} for ${election.unit}. ` +
            'Your decisions affect your classmates and course unit. Lead fairly, responsibly and accountably.';

          const announcement =
            `${winnerName} is now your ${positionLabel} for ${election.unit}. ` +
            "Let's cooperate, support our new student leader and congratulate them!";

          // Notifications stay outside transactions and retain their dedupe keys.
          await notifyElectionWinner(
            election._id.toString(),
            winnerId,
            privateMessage,
            { pushTitle: 'Congratulations on your election victory' }
          );

          await notifyEligibleElectionStudents(
            election._id.toString(),
            'election_leader_announcement',
            announcement,
            { pushTitle: 'Your new student leader has been elected' }
          );

          const markerResult = await runFenced((session) =>
            Election.updateOne(
              {
                _id: election._id,
                status: 'completed',
                winnerNotificationsSentAt: { $exists: false },
              },
              { $set: { winnerNotificationsSentAt: new Date() } },
              { session }
            )
          );

          if (!markerResult) return;

          if (markerResult.modifiedCount === 1) {
            console.log(
              `[Election Worker] Winner notifications processed: ${election._id}`
            );
          }
        } catch (error) {
          if (handleOwnershipLoss(error)) return;
          console.error(
            `[Election Worker] Winner notifications failed: ${election._id}`,
            error
          );
        }
      }
    } catch (error) {
      if (handleOwnershipLoss(error)) return;
      console.error('[Election Worker] Completed-election scan failed:', error);
    }
  } catch (error) {
    if (handleOwnershipLoss(error)) return;
    console.error('[Election Worker] Sweep failed:', error);
  } finally {
    sweepRunning = false;
  }
}

export function startElectionDeadlineWorker(): void {
  if (workerStarted) return;

  workerStarted = true;
  console.log('[Election Worker] Worker started.');

  stopWorker = startWorkerLoop(
    runElectionDeadlineSweep,
    INTERVAL_MS,
    'Election Worker'
  );
}

export async function stopElectionDeadlineWorker(): Promise<void> {
  if (!stopWorker) return;

  const stop = stopWorker;
  stopWorker = null;

  try {
    await stop();

    if (ownershipToken) {
      await releaseWorkerOwnership(ownershipToken);
    }
  } finally {
    ownershipToken = null;
    workerStarted = false;
  }
}
