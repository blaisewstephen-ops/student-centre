import {
  WorkerOwnership,
  type IWorkerOwnership,
  type WorkerOwnerType,
} from '../models/WorkerOwnership';

export interface WorkerOwnershipToken {
  workerName: string;
  ownerType: WorkerOwnerType;
  ownerId: string;
  generation: number;
  leaseUntil: Date;
  lastHeartbeatAt: Date;
}

export interface WorkerOwnershipOptions {
  workerName: string;
  ownerType: WorkerOwnerType;
  ownerId: string;
  leaseDurationMs: number;
  now?: Date;
}

function validateOptions(options: WorkerOwnershipOptions): Date {
  if (
    typeof options.workerName !== 'string' ||
    !options.workerName.trim() ||
    options.workerName.trim().length > 120
  ) {
    throw new Error('workerName must be a non-empty string of at most 120 characters.');
  }

  if (!['node', 'cloudflare'].includes(options.ownerType)) {
    throw new Error('ownerType must be node or cloudflare.');
  }

  if (
    typeof options.ownerId !== 'string' ||
    !options.ownerId.trim() ||
    options.ownerId.trim().length > 200
  ) {
    throw new Error('ownerId must be a non-empty string of at most 200 characters.');
  }

  if (
    !Number.isSafeInteger(options.leaseDurationMs) ||
    options.leaseDurationMs <= 0
  ) {
    throw new Error('leaseDurationMs must be a positive safe integer.');
  }

  const now = options.now ?? new Date();

  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('now must be a valid Date.');
  }

  return now;
}

function buildLeaseUntil(now: Date, leaseDurationMs: number): Date {
  const leaseUntil = new Date(now.getTime() + leaseDurationMs);

  if (!Number.isFinite(leaseUntil.getTime())) {
    throw new Error('The requested lease duration produces an invalid lease date.');
  }

  return leaseUntil;
}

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

function toToken(
  record: Pick<
    IWorkerOwnership,
    | 'workerName'
    | 'ownerType'
    | 'ownerId'
    | 'generation'
    | 'leaseUntil'
    | 'lastHeartbeatAt'
  >
): WorkerOwnershipToken {
  return {
    workerName: record.workerName,
    ownerType: record.ownerType,
    ownerId: record.ownerId,
    generation: record.generation,
    leaseUntil: record.leaseUntil,
    lastHeartbeatAt: record.lastHeartbeatAt,
  };
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: number }).code === 11000
  );
}

/**
 * Atomically acquires an unowned/expired worker group.
 *
 * The unique workerName index and duplicate-key handling make simultaneous
 * first acquisitions safe. Every successful acquisition increments the
 * fencing generation. An active lease cannot be taken over.
 */
export async function acquireWorkerOwnership(
  options: WorkerOwnershipOptions
): Promise<WorkerOwnershipToken | null> {
  const now = validateOptions(options);
  const leaseUntil = buildLeaseUntil(now, options.leaseDurationMs);

  try {
    const record = await WorkerOwnership.findOneAndUpdate(
      {
        workerName: options.workerName.trim(),
        $or: [
          { leaseUntil: { $lte: now } },
          { leaseUntil: { $exists: false } },
        ],
      },
      {
        $set: {
          workerName: options.workerName.trim(),
          ownerType: options.ownerType,
          ownerId: options.ownerId.trim(),
          leaseUntil,
          lastHeartbeatAt: now,
        },
        $inc: { generation: 1 },
      },
      {
        returnDocument: 'after',
        upsert: true,
        setDefaultsOnInsert: false,
        runValidators: true,
      }
    );

    return record ? toToken(record) : null;
  } catch (error) {
    // A concurrent upsert may lose the unique-index race. It did not acquire
    // ownership and must not proceed as an owner.
    if (isDuplicateKeyError(error)) return null;
    throw error;
  }
}

/**
 * Renews only the exact, currently active owner and generation.
 * A stale owner cannot renew after takeover or lease expiration.
 */
export async function renewWorkerOwnership(
  token: WorkerOwnershipToken,
  leaseDurationMs: number,
  now = new Date()
): Promise<WorkerOwnershipToken | null> {
  validateToken(token);

  if (!Number.isSafeInteger(leaseDurationMs) || leaseDurationMs <= 0) {
    throw new Error('leaseDurationMs must be a positive safe integer.');
  }

  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('now must be a valid Date.');
  }

  const leaseUntil = buildLeaseUntil(now, leaseDurationMs);

  const record = await WorkerOwnership.findOneAndUpdate(
    {
      workerName: token.workerName,
      ownerType: token.ownerType,
      ownerId: token.ownerId,
      generation: token.generation,
      leaseUntil: { $gt: now },
    },
    {
      $set: {
        leaseUntil,
        lastHeartbeatAt: now,
      },
    },
    { returnDocument: 'after', runValidators: true }
  );

  return record ? toToken(record) : null;
}

/**
 * Releases only the exact, currently active owner and generation.
 */
export async function releaseWorkerOwnership(
  token: WorkerOwnershipToken,
  now = new Date()
): Promise<boolean> {
  validateToken(token);

  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('now must be a valid Date.');
  }

  const record = await WorkerOwnership.findOneAndUpdate(
    {
      workerName: token.workerName,
      ownerType: token.ownerType,
      ownerId: token.ownerId,
      generation: token.generation,
      leaseUntil: { $gt: now },
    },
    {
      $set: {
        leaseUntil: now,
        lastHeartbeatAt: now,
      },
    },
    { returnDocument: 'after' }
  );

  return record != null;
}

/**
 * Include this filter in protected MongoDB writes. It fences out an old
 * owner after its lease expires or a newer generation takes ownership.
 */
export function buildOwnershipFenceFilter(
  token: WorkerOwnershipToken,
  now = new Date()
): Record<string, unknown> {
  validateToken(token);

  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('now must be a valid Date.');
  }

  return {
    workerName: token.workerName,
    ownerType: token.ownerType,
    ownerId: token.ownerId,
    generation: token.generation,
    leaseUntil: { $gt: now },
  };
}
