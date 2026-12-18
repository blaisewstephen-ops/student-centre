import assert from 'node:assert/strict';
import test from 'node:test';

import { WorkerOwnership } from '../../src/models/WorkerOwnership';
import {
  acquireWorkerOwnership,
  buildOwnershipFenceFilter,
  releaseWorkerOwnership,
  renewWorkerOwnership,
  type WorkerOwnershipToken,
} from '../../src/services/worker-ownership.service';

const now = new Date('2026-12-18T05:00:00.000Z');

function token(
  overrides: Partial<WorkerOwnershipToken> = {}
): WorkerOwnershipToken {
  return {
    workerName: 'event-processing',
    ownerType: 'node',
    ownerId: 'node-instance-1',
    generation: 4,
    leaseUntil: new Date('2026-12-18T05:01:00.000Z'),
    lastHeartbeatAt: now,
    ...overrides,
  };
}

function record(overrides: Partial<WorkerOwnershipToken> = {}) {
  return token(overrides);
}

test('ownership model requires valid identity and fencing fields', () => {
  const valid = new WorkerOwnership({
    ...record(),
  });

  assert.equal(valid.validateSync(), undefined);

  const invalidOwner = new WorkerOwnership({
    ...record(),
    ownerType: 'browser',
  });

  assert.ok(invalidOwner.validateSync()?.errors.ownerType);

  const invalidGeneration = new WorkerOwnership({
    ...record(),
    generation: 0,
  });

  assert.ok(invalidGeneration.validateSync()?.errors.generation);
});

test('acquisition uses an atomic expired-lease filter and increments generation', async (t) => {
  let capturedFilter: any;
  let capturedUpdate: any;
  let capturedOptions: any;

  t.mock.method(WorkerOwnership as any, 'findOneAndUpdate', async (
    filter: any,
    update: any,
    options: any
  ) => {
    capturedFilter = filter;
    capturedUpdate = update;
    capturedOptions = options;
    return record({ generation: 5 });
  });

  const result = await acquireWorkerOwnership({
    workerName: 'event-processing',
    ownerType: 'cloudflare',
    ownerId: 'do-instance-1',
    leaseDurationMs: 30_000,
    now,
  });

  assert.equal(result?.generation, 5);
  assert.equal(capturedFilter.workerName, 'event-processing');
  assert.deepEqual(capturedFilter.$or, [
    { leaseUntil: { $lte: now } },
    { leaseUntil: { $exists: false } },
  ]);
  assert.equal(capturedUpdate.$inc.generation, 1);
  assert.equal(capturedUpdate.$set.ownerType, 'cloudflare');
  assert.equal(capturedUpdate.$set.ownerId, 'do-instance-1');
  assert.equal(
    capturedUpdate.$set.leaseUntil.getTime(),
    now.getTime() + 30_000
  );
  assert.equal(capturedOptions.upsert, true);
  assert.equal(capturedOptions.returnDocument, 'after');
});

test('a duplicate-key race means acquisition was not granted', async (t) => {
  t.mock.method(WorkerOwnership as any, 'findOneAndUpdate', async () => {
    const error: any = new Error('duplicate key');
    error.code = 11000;
    throw error;
  });

  const result = await acquireWorkerOwnership({
    workerName: 'event-processing',
    ownerType: 'node',
    ownerId: 'node-instance-2',
    leaseDurationMs: 30_000,
    now,
  });

  assert.equal(result, null);
});

test('acquisition rejects invalid lease durations before database access', async (t) => {
  let called = false;

  t.mock.method(WorkerOwnership as any, 'findOneAndUpdate', async () => {
    called = true;
    return null;
  });

  await assert.rejects(
    acquireWorkerOwnership({
      workerName: 'event-processing',
      ownerType: 'node',
      ownerId: 'node-instance-1',
      leaseDurationMs: 0,
      now,
    }),
    /positive safe integer/
  );

  assert.equal(called, false);
});

test('renewal requires the exact owner, generation and unexpired lease', async (t) => {
  let capturedFilter: any;
  let capturedUpdate: any;

  t.mock.method(WorkerOwnership as any, 'findOneAndUpdate', async (
    filter: any,
    update: any
  ) => {
    capturedFilter = filter;
    capturedUpdate = update;
    return record({
      leaseUntil: new Date(now.getTime() + 60_000),
      lastHeartbeatAt: now,
    });
  });

  const result = await renewWorkerOwnership(token(), 60_000, now);

  assert.equal(result?.generation, 4);
  assert.equal(capturedFilter.workerName, 'event-processing');
  assert.equal(capturedFilter.ownerType, 'node');
  assert.equal(capturedFilter.ownerId, 'node-instance-1');
  assert.equal(capturedFilter.generation, 4);
  assert.deepEqual(capturedFilter.leaseUntil, { $gt: now });
  assert.equal(
    capturedUpdate.$set.leaseUntil.getTime(),
    now.getTime() + 60_000
  );
});

test('renewal returns null when the owner has lost its lease', async (t) => {
  t.mock.method(WorkerOwnership as any, 'findOneAndUpdate', async () => null);

  const result = await renewWorkerOwnership(token(), 60_000, now);

  assert.equal(result, null);
});

test('release requires the exact active generation', async (t) => {
  let capturedFilter: any;
  let capturedUpdate: any;

  t.mock.method(WorkerOwnership as any, 'findOneAndUpdate', async (
    filter: any,
    update: any
  ) => {
    capturedFilter = filter;
    capturedUpdate = update;
    return record({ leaseUntil: now });
  });

  const released = await releaseWorkerOwnership(token(), now);

  assert.equal(released, true);
  assert.equal(capturedFilter.generation, 4);
  assert.equal(capturedFilter.ownerId, 'node-instance-1');
  assert.deepEqual(capturedFilter.leaseUntil, { $gt: now });
  assert.equal(capturedUpdate.$set.leaseUntil, now);
});

test('release returns false when the exact owner no longer holds the lease', async (t) => {
  t.mock.method(WorkerOwnership as any, 'findOneAndUpdate', async () => null);

  assert.equal(await releaseWorkerOwnership(token(), now), false);
});

test('fencing filter includes identity, generation and active lease', () => {
  const fence = buildOwnershipFenceFilter(token(), now);

  assert.deepEqual(fence, {
    workerName: 'event-processing',
    ownerType: 'node',
    ownerId: 'node-instance-1',
    generation: 4,
    leaseUntil: { $gt: now },
  });
});

test('renewal rejects an invalid ownership token before database access', async (t) => {
  let called = false;

  t.mock.method(WorkerOwnership as any, 'findOneAndUpdate', async () => {
    called = true;
    return null;
  });

  await assert.rejects(
    renewWorkerOwnership(
      token({ generation: 0 }),
      60_000,
      now
    ),
    /generation is invalid/
  );

  assert.equal(called, false);
});

test('release rejects an invalid ownership token before database access', async (t) => {
  let called = false;

  t.mock.method(WorkerOwnership as any, 'findOneAndUpdate', async () => {
    called = true;
    return null;
  });

  await assert.rejects(
    releaseWorkerOwnership(
      token({ ownerId: '   ' }),
      now
    ),
    /ownerId is invalid/
  );

  assert.equal(called, false);
});

test('fencing filter rejects an invalid ownership token', () => {
  assert.throws(
    () => buildOwnershipFenceFilter(
      token({ leaseUntil: new Date('invalid') }),
      now
    ),
    /leaseUntil is invalid/
  );
});

test('renewal rejects an invalid heartbeat date before database access', async (t) => {
  let called = false;

  t.mock.method(WorkerOwnership as any, 'findOneAndUpdate', async () => {
    called = true;
    return null;
  });

  await assert.rejects(
    renewWorkerOwnership(
      token({ lastHeartbeatAt: new Date('invalid') }),
      60_000,
      now
    ),
    /lastHeartbeatAt is invalid/
  );

  assert.equal(called, false);
});

test('release treats an undefined database result as not released', async (t) => {
  t.mock.method(
    WorkerOwnership as any,
    'findOneAndUpdate',
    async () => undefined
  );

  assert.equal(
    await releaseWorkerOwnership(token(), now),
    false
  );
});


test('acquisition rejects identifiers exceeding model limits before database access', async (t) => {
  let called = false;

  t.mock.method(WorkerOwnership as any, 'findOneAndUpdate', async () => {
    called = true;
    return null;
  });

  await assert.rejects(
    acquireWorkerOwnership({
      workerName: 'w'.repeat(121),
      ownerType: 'node',
      ownerId: 'node-instance-1',
      leaseDurationMs: 30_000,
      now,
    }),
    /workerName must be/
  );

  await assert.rejects(
    acquireWorkerOwnership({
      workerName: 'event-processing',
      ownerType: 'node',
      ownerId: 'o'.repeat(201),
      leaseDurationMs: 30_000,
      now,
    }),
    /ownerId must be/
  );

  assert.equal(called, false);
});

test('acquisition rejects a lease date that overflows JavaScript Date', async (t) => {
  let called = false;

  t.mock.method(WorkerOwnership as any, 'findOneAndUpdate', async () => {
    called = true;
    return null;
  });

  await assert.rejects(
    acquireWorkerOwnership({
      workerName: 'event-processing',
      ownerType: 'node',
      ownerId: 'node-instance-1',
      leaseDurationMs: 1,
      now: new Date(8_640_000_000_000_000),
    }),
    /invalid lease date/
  );

  assert.equal(called, false);
});

test('renewal rejects a lease date that overflows JavaScript Date before database access', async (t) => {
  let called = false;

  t.mock.method(WorkerOwnership as any, 'findOneAndUpdate', async () => {
    called = true;
    return null;
  });

  await assert.rejects(
    renewWorkerOwnership(
      token(),
      1,
      new Date(8_640_000_000_000_000)
    ),
    /invalid lease date/
  );

  assert.equal(called, false);
});
