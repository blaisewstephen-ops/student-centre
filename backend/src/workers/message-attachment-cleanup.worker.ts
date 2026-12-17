import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import { MessageAttachmentUpload } from '../models/MessageAttachmentUpload';
import { Message } from '../models/Message';
import { getR2 } from '../config/r2';
import { startWorkerLoop } from './worker-lifecycle';

const POLL_INTERVAL_MS = 60_000;
const LEASE_MS = 60_000;
const BATCH_LIMIT = 20;

let running = false;
let workerStarted = false;
let stopWorker: (() => Promise<void>) | null = null;

async function claimExpiredUpload(now: Date) {
  return MessageAttachmentUpload.findOneAndUpdate(
    {
      expiresAt: { $lte: now },
      claimedAt: null,
      message: { $exists: false },
      $or: [
        { cleanupLeaseUntil: { $exists: false } },
        { cleanupLeaseUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        cleanupLeaseUntil: new Date(now.getTime() + LEASE_MS),
      },
    },
    {
      new: true,
      sort: { expiresAt: 1 },
    }
  );
}

async function claimDeletedMessageUpload(now: Date) {
  const leaseUntil = new Date(now.getTime() + LEASE_MS);

  const candidates = await MessageAttachmentUpload.find({
    message: { $exists: true },
    claimedAt: { $exists: true },
    $or: [
      { cleanupLeaseUntil: { $exists: false } },
      { cleanupLeaseUntil: { $lte: now } },
    ],
  })
    .sort({ updatedAt: 1 })
    .limit(BATCH_LIMIT)
    .select('_id message');

  for (const candidate of candidates) {
    if (!candidate.message) continue;

    const deletedMessage = await Message.exists({
      _id: candidate.message,
      isDeleted: true,
    });

    if (!deletedMessage) continue;

    const claimed = await MessageAttachmentUpload.findOneAndUpdate(
      {
        _id: candidate._id,
        message: candidate.message,
        claimedAt: { $exists: true },
        $or: [
          { cleanupLeaseUntil: { $exists: false } },
          { cleanupLeaseUntil: { $lte: now } },
        ],
      },
      { $set: { cleanupLeaseUntil: leaseUntil } },
      { new: true }
    );

    if (claimed) return claimed;
  }

  return null;
}

async function claimOrphanedUpload(now: Date) {
  const candidates = await MessageAttachmentUpload.find({
    expiresAt: { $lte: now },
    claimedAt: { $exists: true },
    message: { $exists: false },
    $or: [
      { cleanupLeaseUntil: { $exists: false } },
      { cleanupLeaseUntil: { $lte: now } },
    ],
  })
    .sort({ expiresAt: 1 })
    .limit(BATCH_LIMIT)
    .select('_id storageKey owner conversation');

  for (const candidate of candidates) {
    // Acquire the lease before checking or reconciling the message.
    const claimed = await MessageAttachmentUpload.findOneAndUpdate(
      {
        _id: candidate._id,
        expiresAt: { $lte: now },
        claimedAt: { $exists: true },
        message: { $exists: false },
        $or: [
          { cleanupLeaseUntil: { $exists: false } },
          { cleanupLeaseUntil: { $lte: now } },
        ],
      },
      {
        $set: {
          cleanupLeaseUntil: new Date(now.getTime() + LEASE_MS),
        },
      },
      { new: true }
    );

    if (!claimed) continue;

    const existingMessage = await Message.findOne({
      attachmentUrl: claimed.storageKey,
      sender: claimed.owner,
      conversation: claimed.conversation,
    }).select('_id');

    if (existingMessage) {
      await MessageAttachmentUpload.updateOne(
        {
          _id: claimed._id,
          cleanupLeaseUntil: claimed.cleanupLeaseUntil,
          message: { $exists: false },
        },
        {
          $set: { message: existingMessage._id },
          $unset: { expiresAt: 1, cleanupLeaseUntil: 1 },
        }
      );
      continue;
    }

    return claimed;
  }

  return null;
}

export async function processOneMessageAttachmentCleanup(): Promise<boolean> {
  const now = new Date();

  let upload = await claimExpiredUpload(now);
  if (!upload) {
    upload = await claimOrphanedUpload(now);
  }
  if (!upload) {
    upload = await claimDeletedMessageUpload(now);
  }

  if (!upload) return false;

  const leaseUntil = upload.cleanupLeaseUntil;
  if (!leaseUntil) return false;

  try {
    const { client, bucket } = getR2();

    // DeleteObject is safe to retry if the object was already removed.
    await client.send(new DeleteObjectCommand({
      Bucket: bucket,
      Key: upload.storageKey,
    }));

    await MessageAttachmentUpload.deleteOne({
      _id: upload._id,
      cleanupLeaseUntil: leaseUntil,
    });

    return true;
  } catch (error) {
    await MessageAttachmentUpload.updateOne(
      {
        _id: upload._id,
        cleanupLeaseUntil: leaseUntil,
      },
      {
        $unset: { cleanupLeaseUntil: 1 },
      }
    ).catch((releaseError) => {
      console.error('[MessageAttachmentCleanup] Lease release failed:', releaseError);
    });

    console.error('[MessageAttachmentCleanup] R2 cleanup failed:', error);
    return false;
  }
}

export async function processMessageAttachmentCleanup(): Promise<void> {
  if (running) return;
  running = true;

  try {
    for (let count = 0; count < BATCH_LIMIT; count += 1) {
      const processed = await processOneMessageAttachmentCleanup();
      if (!processed) break;
    }
  } catch (error) {
    console.error('[MessageAttachmentCleanup] Worker cycle failed:', error);
  } finally {
    running = false;
  }
}

export function startMessageAttachmentCleanupWorker(): void {
  if (workerStarted) return;

  workerStarted = true;
  console.log('[MessageAttachmentCleanup] Worker started.');

  stopWorker = startWorkerLoop(
    processMessageAttachmentCleanup,
    POLL_INTERVAL_MS,
    'MessageAttachmentCleanup'
  );
}

export async function stopMessageAttachmentCleanupWorker(): Promise<void> {
  if (!stopWorker) return;

  const stop = stopWorker;
  stopWorker = null;
  await stop();
  workerStarted = false;
}
