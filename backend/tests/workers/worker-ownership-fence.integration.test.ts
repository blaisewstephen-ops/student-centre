import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';

import { WorkerOwnership } from '../../src/models/WorkerOwnership';
import {
  acquireWorkerOwnership,
} from '../../src/services/worker-ownership.service';
import {
  runWithWorkerOwnershipFence,
  WorkerOwnershipLostError,
} from '../../src/services/worker-ownership-fence.service';

const EXPECTED_DATABASE = 'students_centre_worker_ownership_test';
const TEST_URI_ENV = 'WORKER_OWNERSHIP_TEST_MONGO_URI';

function getValidatedTestUri(): string {
  const uri = process.env[TEST_URI_ENV];

  if (!uri) {
    throw new Error(
      `${TEST_URI_ENV} is required. No application URI fallback is permitted.`
    );
  }

  let parsed: URL;

  try {
    parsed = new URL(uri);
  } catch {
    throw new Error('The dedicated MongoDB test URI is malformed.');
  }

  if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol)) {
    throw new Error('The dedicated URI must use MongoDB protocol.');
  }

  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));

  if (databaseName !== EXPECTED_DATABASE) {
    throw new Error(
      `Refusing to run: URI must select the dedicated ${EXPECTED_DATABASE} database.`
    );
  }

  return uri;
}

test(
  'real replica-set transaction rejects a stale owner and commits only the current owner',
  { timeout: 60000 },
  async () => {
    const uri = getValidatedTestUri();
    const runId = randomUUID();
    const workerName = `ownership-integration-${runId}`;

    let connected = false;

    try {
      await mongoose.connect(uri, {
        serverSelectionTimeoutMS: 10000,
        connectTimeoutMS: 10000,
      });
      connected = true;

      const db = mongoose.connection.db;
      assert.ok(db, 'MongoDB database connection must be available.');

      const hello = await db.admin().command({ hello: 1 });

      assert.equal(
        typeof hello.setName,
        'string',
        'The target must be a MongoDB replica set.'
      );
      assert.equal(
        typeof hello.logicalSessionTimeoutMinutes,
        'number',
        'The target must support sessions and transactions.'
      );

      await WorkerOwnership.init();

      const records = db.collection<{
        _id: string;
        testRunId: string;
        owner: string;
      }>('worker_ownership_fence_integration_records');

      const firstOwner = await acquireWorkerOwnership({
        workerName,
        ownerType: 'node',
        ownerId: `old-owner-${runId}`,
        leaseDurationMs: 60000,
      });

      assert.ok(firstOwner, 'First owner should acquire the lease.');

      const expiredAt = new Date(Date.now() - 1000);

      const expiryUpdate = await WorkerOwnership.updateOne(
        {
          workerName,
          generation: firstOwner.generation,
          ownerId: firstOwner.ownerId,
        },
        { $set: { leaseUntil: expiredAt } }
      );

      assert.equal(expiryUpdate.matchedCount, 1);

      const secondOwner = await acquireWorkerOwnership({
        workerName,
        ownerType: 'node',
        ownerId: `new-owner-${runId}`,
        leaseDurationMs: 60000,
      });

      assert.ok(secondOwner, 'Second owner should acquire the expired lease.');
      assert.equal(
        secondOwner.generation,
        firstOwner.generation + 1,
        'Takeover must increment the fencing generation.'
      );

      await assert.rejects(
        runWithWorkerOwnershipFence(firstOwner, async (session) => {
          await records.insertOne(
            { _id: `stale-${runId}`, testRunId: runId, owner: 'stale' },
            { session }
          );
        }),
        WorkerOwnershipLostError
      );

      assert.equal(
        await records.countDocuments({ testRunId: runId }),
        0,
        'A stale owner must not commit protected application data.'
      );

      await runWithWorkerOwnershipFence(secondOwner, async (session) => {
        await records.insertOne(
          { _id: `current-${runId}`, testRunId: runId, owner: 'current' },
          { session }
        );
      });

      assert.equal(
        await records.countDocuments({ testRunId: runId }),
        1,
        'The current owner should commit its protected operation.'
      );

      const committed = await records.findOne({ _id: `current-${runId}` });
      assert.equal(committed?.owner, 'current');

      console.log(
        'Replica-set transaction test passed: stale owner rejected; current owner committed.'
      );
    } finally {
      if (connected && mongoose.connection.db) {
        try {
          await mongoose.connection.db
            .collection('worker_ownership_fence_integration_records')
            .deleteMany({ testRunId: runId });

          await WorkerOwnership.deleteOne({ workerName });
        } finally {
          await mongoose.disconnect();
        }
      }
    }
  }
);


test(
  'ownership takeover waits for an in-flight fenced transaction',
  { timeout: 60000 },
  async () => {
    const uri = getValidatedTestUri();
    const runId = randomUUID();
    const workerName = `ownership-concurrency-${runId}`;

    let connected = false;
    let releaseTransaction: () => void = () => {};
    let fencedOperation: Promise<void> | undefined;
    let takeoverOperation: ReturnType<typeof acquireWorkerOwnership> | undefined;

    try {
      await mongoose.connect(uri, {
        serverSelectionTimeoutMS: 10000,
        connectTimeoutMS: 10000,
      });
      connected = true;

      const db = mongoose.connection.db;
      assert.ok(db, 'MongoDB database connection must be available.');

      const hello = await db.admin().command({ hello: 1 });
      assert.equal(typeof hello.setName, 'string');

      await WorkerOwnership.init();

      const records = db.collection<{
        _id: string;
        testRunId: string;
        owner: string;
      }>('worker_ownership_fence_integration_records');

      const firstOwner = await acquireWorkerOwnership({
        workerName,
        ownerType: 'node',
        ownerId: `first-${runId}`,
        leaseDurationMs: 1500,
      });

      assert.ok(firstOwner, 'First owner should acquire the lease.');

      let signalEntered!: () => void;
      const transactionEntered = new Promise<void>((resolve) => {
        signalEntered = resolve;
      });

      const transactionGate = new Promise<void>((resolve) => {
        releaseTransaction = resolve;
      });

      fencedOperation = runWithWorkerOwnershipFence(
        firstOwner,
        async (session) => {
          await records.insertOne(
            {
              _id: `in-flight-${runId}`,
              testRunId: runId,
              owner: 'first',
            },
            { session }
          );

          signalEntered();
          await transactionGate;
        }
      );

      await transactionEntered;

      // Keep the first transaction open until its original lease has expired.
      const waitUntilExpired =
        firstOwner.leaseUntil.getTime() - Date.now() + 150;

      if (waitUntilExpired > 0) {
        await new Promise<void>((resolve) =>
          setTimeout(resolve, waitUntilExpired)
        );
      }

      let takeoverSettled = false;

      takeoverOperation = acquireWorkerOwnership({
        workerName,
        ownerType: 'node',
        ownerId: `second-${runId}`,
        leaseDurationMs: 60000,
      }).then(
        (result) => {
          takeoverSettled = true;
          return result;
        },
        (error) => {
          takeoverSettled = true;
          throw error;
        }
      );

      // Give MongoDB time to process the competing ownership update.
      await new Promise<void>((resolve) => setTimeout(resolve, 300));

      assert.equal(
        takeoverSettled,
        false,
        'Second owner must not acquire ownership while the first transaction is open.'
      );

      // Allow the first transaction to commit, then await the takeover.
      releaseTransaction();
      await fencedOperation;

      const secondOwner = await takeoverOperation;

      assert.ok(
        secondOwner,
        'Second owner should acquire ownership after the first transaction finishes.'
      );

      assert.equal(
        secondOwner.generation,
        firstOwner.generation + 1,
        'Successful takeover must increment the fencing generation.'
      );

      assert.equal(
        await records.countDocuments({ testRunId: runId }),
        1,
        'The first transaction should commit exactly one protected record.'
      );

      const committed = await records.findOne({
        _id: `in-flight-${runId}`,
      });

      assert.equal(committed?.owner, 'first');

      console.log(
        'Concurrency test passed: takeover waited until the fenced transaction committed.'
      );
    } finally {
      // Always release the transaction gate, including on assertion failures.
      releaseTransaction();

      if (fencedOperation) {
        await fencedOperation.catch(() => {});
      }

      if (takeoverOperation) {
        await takeoverOperation.catch(() => {});
      }

      if (connected && mongoose.connection.db) {
        try {
          await mongoose.connection.db
            .collection('worker_ownership_fence_integration_records')
            .deleteMany({ testRunId: runId });

          await WorkerOwnership.deleteOne({ workerName });
        } finally {
          await mongoose.disconnect();
        }
      }
    }
  }
);
