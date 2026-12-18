import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose, { type ClientSession } from 'mongoose';

import { WorkerOwnership } from '../../src/models/WorkerOwnership';
import {
  runWithWorkerOwnershipFence,
  WorkerOwnershipLostError,
} from '../../src/services/worker-ownership-fence.service';
import type { WorkerOwnershipToken } from '../../src/services/worker-ownership.service';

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

function installSessionMock(
  t: test.TestContext,
  onTransaction?: (callback: () => Promise<unknown>) => Promise<unknown>,
  onEndSession?: () => Promise<void>
) {
  let transactionCalls = 0;
  let ended = false;

  const fakeSession = {
    withTransaction: async (callback: () => Promise<unknown>) => {
      transactionCalls += 1;

      if (onTransaction) {
        return onTransaction(callback);
      }

      return callback();
    },
    endSession: async () => {
      ended = true;
      await onEndSession?.();
    },
  };

  t.mock.method(
    mongoose as any,
    'startSession',
    async () => fakeSession as unknown as ClientSession
  );

  return {
    fakeSession,
    get transactionCalls() {
      return transactionCalls;
    },
    get ended() {
      return ended;
    },
  };
}

test('fenced operation writes ownership and runs using the same session', async (t) => {
  const session = installSessionMock(t);
  let capturedFilter: any;
  let capturedOptions: any;
  let operationSession: ClientSession | undefined;

  t.mock.method(WorkerOwnership as any, 'updateOne', async (
    filter: any,
    update: any,
    options: any
  ) => {
    capturedFilter = filter;
    capturedOptions = options;
    assert.ok(update.$set.lastHeartbeatAt instanceof Date);
    return { matchedCount: 1 };
  });

  const expected = { processed: true };

  const result = await runWithWorkerOwnershipFence(
    token(),
    async (activeSession) => {
      operationSession = activeSession;
      return expected;
    }
  );

  assert.equal(result, expected);
  assert.equal(capturedFilter.workerName, 'event-processing');
  assert.equal(capturedFilter.ownerType, 'node');
  assert.equal(capturedFilter.ownerId, 'node-instance-1');
  assert.equal(capturedFilter.generation, 4);
  assert.ok(capturedFilter.leaseUntil.$gt instanceof Date);
  assert.equal(capturedOptions.session, session.fakeSession);
  assert.equal(operationSession, session.fakeSession);
  assert.equal(session.transactionCalls, 1);
  assert.equal(session.ended, true);
});

test('stale ownership prevents the protected operation from running', async (t) => {
  const session = installSessionMock(t);
  let operationCalled = false;

  t.mock.method(WorkerOwnership as any, 'updateOne', async () => ({
    matchedCount: 0,
  }));

  await assert.rejects(
    runWithWorkerOwnershipFence(token(), async () => {
      operationCalled = true;
    }),
    WorkerOwnershipLostError
  );

  assert.equal(operationCalled, false);
  assert.equal(session.ended, true);
});

test('database operation errors propagate and the session is ended', async (t) => {
  const session = installSessionMock(t);

  t.mock.method(WorkerOwnership as any, 'updateOne', async () => ({
    matchedCount: 1,
  }));

  const failure = new Error('simulated database failure');

  await assert.rejects(
    runWithWorkerOwnershipFence(token(), async () => {
      throw failure;
    }),
    (error: unknown) => error === failure
  );

  assert.equal(session.ended, true);
});

test('invalid ownership generation is rejected before starting a session', async (t) => {
  let sessionStarted = false;

  t.mock.method(
    mongoose as any,
    'startSession',
    async () => {
      sessionStarted = true;
      throw new Error('Should not start a session');
    }
  );

  await assert.rejects(
    runWithWorkerOwnershipFence(
      token({ generation: 0 }),
      async () => undefined
    ),
    /generation is invalid/
  );

  assert.equal(sessionStarted, false);
});

test('transaction callback retries recheck ownership before repeating work', async (t) => {
  const session = installSessionMock(t, async (callback) => {
    await callback();
    return callback();
  });

  let ownershipChecks = 0;
  let operationCalls = 0;

  t.mock.method(WorkerOwnership as any, 'updateOne', async () => {
    ownershipChecks += 1;
    return { matchedCount: 1 };
  });

  const result = await runWithWorkerOwnershipFence(
    token(),
    async () => {
      operationCalls += 1;
      return operationCalls;
    }
  );

  assert.equal(result, 2);
  assert.equal(ownershipChecks, 2);
  assert.equal(operationCalls, 2);
  assert.equal(session.ended, true);
});


test('fence rejects oversized identifiers before starting a session', async (t) => {
  let sessionStarted = false;

  t.mock.method(
    mongoose as any,
    'startSession',
    async () => {
      sessionStarted = true;
      throw new Error('Should not start a session');
    }
  );

  await assert.rejects(
    runWithWorkerOwnershipFence(
      token({ workerName: 'w'.repeat(121) }),
      async () => undefined
    ),
    /workerName is invalid/
  );

  await assert.rejects(
    runWithWorkerOwnershipFence(
      token({ ownerId: 'o'.repeat(201) }),
      async () => undefined
    ),
    /ownerId is invalid/
  );

  assert.equal(sessionStarted, false);
});

test('fence rejects an invalid heartbeat date before starting a session', async (t) => {
  let sessionStarted = false;

  t.mock.method(
    mongoose as any,
    'startSession',
    async () => {
      sessionStarted = true;
      throw new Error('Should not start a session');
    }
  );

  await assert.rejects(
    runWithWorkerOwnershipFence(
      token({ lastHeartbeatAt: new Date('invalid') }),
      async () => undefined
    ),
    /lastHeartbeatAt is invalid/
  );

  assert.equal(sessionStarted, false);
});

test('session cleanup failure does not replace the original operation failure', async (t) => {
  const cleanupFailure = new Error('simulated session cleanup failure');
  const operationFailure = new Error('original transaction failure');

  const session = installSessionMock(
    t,
    undefined,
    async () => {
      throw cleanupFailure;
    }
  );

  t.mock.method(WorkerOwnership as any, 'updateOne', async () => ({
    matchedCount: 1,
  }));

  await assert.rejects(
    runWithWorkerOwnershipFence(token(), async () => {
      throw operationFailure;
    }),
    (error: unknown) => error === operationFailure
  );

  assert.equal(session.ended, true);
});

test('session cleanup failure propagates after a successful operation', async (t) => {
  const cleanupFailure = new Error('simulated session cleanup failure');

  const session = installSessionMock(
    t,
    undefined,
    async () => {
      throw cleanupFailure;
    }
  );

  t.mock.method(WorkerOwnership as any, 'updateOne', async () => ({
    matchedCount: 1,
  }));

  await assert.rejects(
    runWithWorkerOwnershipFence(token(), async () => 'completed'),
    (error: unknown) => error === cleanupFailure
  );

  assert.equal(session.ended, true);
});
