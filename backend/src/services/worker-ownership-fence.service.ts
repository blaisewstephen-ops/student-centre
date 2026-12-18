import mongoose, { type ClientSession } from 'mongoose';

import { WorkerOwnership } from '../models/WorkerOwnership';
import type { WorkerOwnershipToken } from './worker-ownership.service';

export class WorkerOwnershipLostError extends Error {
  constructor(workerName: string, generation: number) {
    super(
      `Worker "${workerName}" no longer holds ownership generation ${generation}.`
    );
    this.name = 'WorkerOwnershipLostError';
  }
}

export type WorkerOwnershipOperation<T> = (
  session: ClientSession
) => Promise<T>;

function validateToken(token: WorkerOwnershipToken): void {
  if (!token || typeof token !== 'object') {
    throw new Error('A valid worker ownership token is required.');
  }

  if (
    typeof token.workerName !== 'string' ||
    !token.workerName.trim() ||
    token.workerName.length > 120
  ) {
    throw new Error('Ownership token workerName is invalid.');
  }

  if (!['node', 'cloudflare'].includes(token.ownerType)) {
    throw new Error('Ownership token ownerType is invalid.');
  }

  if (
    typeof token.ownerId !== 'string' ||
    !token.ownerId.trim() ||
    token.ownerId.length > 200
  ) {
    throw new Error('Ownership token ownerId is invalid.');
  }

  if (
    !Number.isSafeInteger(token.generation) ||
    token.generation < 1
  ) {
    throw new Error('Ownership token generation is invalid.');
  }

  if (
    !(token.leaseUntil instanceof Date) ||
    !Number.isFinite(token.leaseUntil.getTime())
  ) {
    throw new Error('Ownership token leaseUntil is invalid.');
  }

  if (
    !(token.lastHeartbeatAt instanceof Date) ||
    !Number.isFinite(token.lastHeartbeatAt.getTime())
  ) {
    throw new Error('Ownership token lastHeartbeatAt is invalid.');
  }
}

/**
 * Executes MongoDB-only work under a transaction that conditionally writes
 * the ownership record before allowing protected application-data writes.
 *
 * The ownership write and application-data writes must use the same session.
 * A concurrent ownership takeover must contend with this write.
 *
 * IMPORTANT:
 * - Every protected database operation must receive and use this session.
 * - Do not perform network calls or external side effects in operation.
 * - The MongoDB driver may retry transaction callbacks. Keep operation
 *   retry-safe and free of external side effects.
 * - This function does not renew or extend the ownership lease.
 */
export async function runWithWorkerOwnershipFence<T>(
  token: WorkerOwnershipToken,
  operation: WorkerOwnershipOperation<T>
): Promise<T> {
  validateToken(token);

  if (typeof operation !== 'function') {
    throw new Error('A worker ownership operation is required.');
  }

  const session = await mongoose.startSession();

  let result!: T;
  let callbackCompleted = false;
  let operationFailed = false;

  try {
    await session.withTransaction(async () => {
      // A transaction callback can be retried by the MongoDB driver.
      callbackCompleted = false;

      const now = new Date();

      const ownershipWrite = await WorkerOwnership.updateOne(
        {
          workerName: token.workerName,
          ownerType: token.ownerType,
          ownerId: token.ownerId,
          generation: token.generation,
          leaseUntil: { $gt: now },
        },
        {
          $set: {
            lastHeartbeatAt: now,
          },
        },
        { session }
      );

      if (ownershipWrite.matchedCount !== 1) {
        throw new WorkerOwnershipLostError(
          token.workerName,
          token.generation
        );
      }

      result = await operation(session);
      callbackCompleted = true;

      return result;
    });

    if (!callbackCompleted) {
      throw new Error(
        `Worker "${token.workerName}" transaction completed without executing its operation.`
      );
    }

    return result;
  } catch (error) {
    operationFailed = true;
    throw error;
  } finally {
    try {
      await session.endSession();
    } catch (cleanupError) {
      // Never replace the original transaction/operation failure with a
      // secondary session-cleanup failure.
      if (!operationFailed) {
        throw cleanupError;
      }
    }
  }
}
