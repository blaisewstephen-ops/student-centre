import assert from 'node:assert/strict';
import test from 'node:test';
import * as R2 from '../../src/config/r2';
import { Message } from '../../src/models/Message';
import { MessageAttachmentUpload } from '../../src/models/MessageAttachmentUpload';
import { processOneMessageAttachmentCleanup } from '../../src/workers/message-attachment-cleanup.worker';

function createUpload(overrides: Record<string, unknown> = {}) {
  return {
    _id: 'upload-1',
    storageKey: 'message-attachments/user-1/12345678-1234-1234-1234-123456789abc',
    cleanupLeaseUntil: new Date(Date.now() + 60_000),
    owner: 'user-1',
    conversation: 'conversation-1',
    ...overrides,
  };
}

test('expired unclaimed upload is deleted from R2 and its staging record is removed', async (t) => {
  const upload = createUpload();
  const deletedObjects: any[] = [];
  const deletedRecords: any[] = [];

  t.mock.method(MessageAttachmentUpload as any, 'findOneAndUpdate', async () => upload);
  t.mock.method(MessageAttachmentUpload as any, 'deleteOne', async (filter: any) => {
    deletedRecords.push(filter);
    return { deletedCount: 1 };
  });
  t.mock.method(R2 as any, 'getR2', () => ({
    bucket: 'test-bucket',
    client: {
      send: async (command: any) => {
        deletedObjects.push(command.input);
        return {};
      },
    },
  }));

  const processed = await processOneMessageAttachmentCleanup();

  assert.equal(processed, true);
  assert.deepEqual(deletedObjects, [{
    Bucket: 'test-bucket',
    Key: upload.storageKey,
  }]);
  assert.deepEqual(deletedRecords, [{
    _id: upload._id,
    cleanupLeaseUntil: upload.cleanupLeaseUntil,
  }]);
});

test('R2 deletion failure releases the lease so cleanup can retry', async (t) => {
  const upload = createUpload();
  const updates: any[] = [];

  t.mock.method(console, 'error', () => {});
  t.mock.method(MessageAttachmentUpload as any, 'findOneAndUpdate', async () => upload);
  t.mock.method(MessageAttachmentUpload as any, 'updateOne', async (...args: any[]) => {
    updates.push(args);
    return { modifiedCount: 1 };
  });
  t.mock.method(R2 as any, 'getR2', () => ({
    bucket: 'test-bucket',
    client: { send: async () => { throw new Error('R2 unavailable'); } },
  }));

  const processed = await processOneMessageAttachmentCleanup();

  assert.equal(processed, false);
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0][1].$unset, { cleanupLeaseUntil: 1 });
});

test('orphaned upload is linked when its message was created successfully', async (t) => {
  const upload = createUpload({ claimedAt: new Date(), expiresAt: new Date(Date.now() - 1) });
  const updates: any[] = [];
  let claimCalls = 0;

  t.mock.method(MessageAttachmentUpload as any, 'findOneAndUpdate', async () => {
    claimCalls += 1;
    return claimCalls === 1 ? null : upload;
  });
  t.mock.method(MessageAttachmentUpload as any, 'find', () => ({
    sort() { return this; },
    limit() { return this; },
    select() { return Promise.resolve([upload]); },
  }));
  t.mock.method(MessageAttachmentUpload as any, 'updateOne', async (...args: any[]) => {
    updates.push(args);
    return { matchedCount: 1, modifiedCount: 1 };
  });
  t.mock.method(Message as any, 'findOne', () => ({
    select: async () => ({ _id: 'message-1' }),
  }));

  const processed = await processOneMessageAttachmentCleanup();

  assert.equal(processed, false);
  assert.equal(claimCalls, 2);
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0][1].$set, { message: 'message-1' });
  assert.deepEqual(updates[0][1].$unset, {
    expiresAt: 1,
    cleanupLeaseUntil: 1,
  });
});

test('orphaned upload without a message is deleted from R2 and MongoDB', async (t) => {
  const upload = createUpload({ claimedAt: new Date(), expiresAt: new Date(Date.now() - 1) });
  const deletedObjects: any[] = [];
  const deletedRecords: any[] = [];
  let claimCalls = 0;

  t.mock.method(MessageAttachmentUpload as any, 'findOneAndUpdate', async () => {
    claimCalls += 1;
    return claimCalls === 1 ? null : upload;
  });
  t.mock.method(MessageAttachmentUpload as any, 'find', () => ({
    sort() { return this; },
    limit() { return this; },
    select() { return Promise.resolve([upload]); },
  }));
  t.mock.method(Message as any, 'findOne', () => ({
    select: async () => null,
  }));
  t.mock.method(MessageAttachmentUpload as any, 'deleteOne', async (filter: any) => {
    deletedRecords.push(filter);
    return { deletedCount: 1 };
  });
  t.mock.method(R2 as any, 'getR2', () => ({
    bucket: 'test-bucket',
    client: {
      send: async (command: any) => {
        deletedObjects.push(command.input);
        return {};
      },
    },
  }));

  const processed = await processOneMessageAttachmentCleanup();

  assert.equal(processed, true);
  assert.deepEqual(deletedObjects, [{
    Bucket: 'test-bucket',
    Key: upload.storageKey,
  }]);
  assert.deepEqual(deletedRecords, [{
    _id: upload._id,
    cleanupLeaseUntil: upload.cleanupLeaseUntil,
  }]);
});
