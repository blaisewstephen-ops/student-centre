import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';

import { CallInvitation } from '../../src/models/CallInvitation';
import { WorkerOwnership } from '../../src/models/WorkerOwnership';
import {
  runCallInvitationExpirySweep,
  startCallInvitationExpiryWorker,
  stopCallInvitationExpiryWorker,
} from '../../src/workers/call-invitation-expiry.worker';

const ownershipRecord = {
  workerName: 'call-invitation-expiry',
  ownerType: 'node' as const,
  ownerId: 'call-expiry-test-owner',
  generation: 1,
  leaseUntil: new Date(Date.now() + 90_000),
  lastHeartbeatAt: new Date(),
};

function mockTransaction(t: any): any {
  const session = {
    withTransaction: async (operation: () => Promise<unknown>) => operation(),
    endSession: async () => {},
  };

  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(
    WorkerOwnership as any,
    'updateOne',
    async () => ({ matchedCount: 1 })
  );

  return session;
}

test('expiry sweep uses ownership, a transaction session, and releases the pair lock', async (t) => {
  let inspectedFilter: any;
  let inspectedUpdate: any;
  let inspectedOptions: any;

  mockTransaction(t);

  t.mock.method(
    WorkerOwnership as any,
    'findOneAndUpdate',
    async () => ownershipRecord
  );

  t.mock.method(
    CallInvitation as any,
    'updateMany',
    async (filter: any, update: any, options: any) => {
      inspectedFilter = filter;
      inspectedUpdate = update;
      inspectedOptions = options;
      return { modifiedCount: 2 };
    }
  );

  await runCallInvitationExpirySweep();

  assert.equal(inspectedFilter.status, 'ringing');
  assert.ok(inspectedFilter.expiresAt.$lte instanceof Date);
  assert.equal(inspectedUpdate.$set.status, 'expired');
  assert.ok(inspectedUpdate.$set.endedAt instanceof Date);
  assert.deepEqual(inspectedUpdate.$unset, { activePairKey: 1 });
  assert.ok(inspectedOptions.session);
});

test('expiry sweep renews ownership and recovers after a database error', async (t) => {
  let attempts = 0;
  let ownershipChecks = 0;

  mockTransaction(t);

  t.mock.method(console, 'error', () => {});

  t.mock.method(
    WorkerOwnership as any,
    'findOneAndUpdate',
    async () => {
      ownershipChecks += 1;
      return ownershipRecord;
    }
  );

  t.mock.method(
    CallInvitation as any,
    'updateMany',
    async (_filter: any, _update: any, options: any) => {
      attempts += 1;
      assert.ok(options.session);

      if (attempts === 1) {
        throw new Error('Temporary database failure');
      }

      return { modifiedCount: 0 };
    }
  );

  await assert.doesNotReject(runCallInvitationExpirySweep());
  await assert.doesNotReject(runCallInvitationExpirySweep());

  assert.equal(attempts, 2);
  assert.equal(ownershipChecks, 2);
});


test('expiry sweep does not update invitations after ownership renewal is denied', async (t) => {
  let updateAttempts = 0;

  t.mock.method(
    WorkerOwnership as any,
    'findOneAndUpdate',
    async () => null
  );

  t.mock.method(
    CallInvitation as any,
    'updateMany',
    async () => {
      updateAttempts += 1;
      return { modifiedCount: 1 };
    }
  );

  await runCallInvitationExpirySweep();

  assert.equal(updateAttempts, 0);
});

test('expiry sweep does not update invitations when ownership reacquisition is denied', async (t) => {
  let updateAttempts = 0;

  t.mock.method(
    WorkerOwnership as any,
    'findOneAndUpdate',
    async () => null
  );

  t.mock.method(
    CallInvitation as any,
    'updateMany',
    async () => {
      updateAttempts += 1;
      return { modifiedCount: 1 };
    }
  );

  await runCallInvitationExpirySweep();

  assert.equal(updateAttempts, 0);
});

test('shutdown waits for an active expiry sweep before releasing ownership', async (t) => {
  let signalSweepStarted!: () => void;
  const sweepStarted = new Promise<void>((resolve) => {
    signalSweepStarted = resolve;
  });

  let finishSweep!: (result: { modifiedCount: number }) => void;
  const pendingSweep = new Promise<{ modifiedCount: number }>((resolve) => {
    finishSweep = resolve;
  });

  let ownershipCalls = 0;
  let releaseCalls = 0;

  t.mock.method(
    WorkerOwnership as any,
    'findOneAndUpdate',
    async () => {
      ownershipCalls += 1;

      if (ownershipCalls === 1) {
        return ownershipRecord;
      }

      releaseCalls += 1;
      return {
        ...ownershipRecord,
        leaseUntil: new Date(),
      };
    }
  );

  t.mock.method(
    WorkerOwnership as any,
    'updateOne',
    async () => ({ matchedCount: 1 })
  );

  t.mock.method(
    mongoose,
    'startSession',
    async () => ({
      withTransaction: async (operation: () => Promise<unknown>) => operation(),
      endSession: async () => {},
    })
  );

  t.mock.method(
    CallInvitation as any,
    'updateMany',
    async () => {
      signalSweepStarted();
      return pendingSweep;
    }
  );

  startCallInvitationExpiryWorker();
  await sweepStarted;

  let stopResolved = false;
  const stopping = stopCallInvitationExpiryWorker().then(() => {
    stopResolved = true;
  });

  await Promise.resolve();

  assert.equal(stopResolved, false);
  assert.equal(releaseCalls, 0);

  finishSweep({ modifiedCount: 0 });
  await stopping;

  assert.equal(stopResolved, true);
  assert.equal(releaseCalls, 1);
  assert.equal(ownershipCalls, 2);
});
