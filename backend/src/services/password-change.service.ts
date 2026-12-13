import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import { Types } from 'mongoose';
import { env } from '../config/env';
import { PasswordChangeVerification } from '../models/PasswordChangeVerification';
import { sendPasswordChangeVerificationEmail } from './email.service';

const CODE_EXPIRY_MINUTES = 10;
const PROOF_EXPIRY_MINUTES = 5;
const RESEND_COOLDOWN_SECONDS = 60;
const MAX_ATTEMPTS = 5;

function hashValue(namespace: string, value: string): string {
  return createHmac('sha256', env.JWT_SECRET)
    .update(`students-centre-${namespace}:${value}`)
    .digest('hex');
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 11000
  );
}

function hashesMatch(storedHash: string, candidateHash: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(storedHash)) {
    return false;
  }

  const stored = Buffer.from(storedHash, 'hex');
  const candidate = Buffer.from(candidateHash, 'hex');

  return stored.length === candidate.length && timingSafeEqual(stored, candidate);
}

export async function createAndSendPasswordChangeCode(
  userId: string,
  email: string
): Promise<void> {
  const userObjectId = new Types.ObjectId(userId);
  const now = new Date();
  const cooldownCutoff = new Date(
    now.getTime() - RESEND_COOLDOWN_SECONDS * 1000
  );
  const code = randomInt(100000, 1000000).toString();
  const codeHash = hashValue('password-change-code', code);
  const expiresAt = new Date(
    now.getTime() + CODE_EXPIRY_MINUTES * 60 * 1000
  );
  const cleanupAt = new Date(
    now.getTime() + (CODE_EXPIRY_MINUTES + PROOF_EXPIRY_MINUTES + 5) * 60 * 1000
  );

  try {
    const record = await PasswordChangeVerification.findOneAndUpdate(
      {
        user: userObjectId,
        $or: [
          { lastSentAt: { $lte: cooldownCutoff } },
          { lastSentAt: { $exists: false } },
        ],
      },
      {
        $set: {
          codeHash,
          expiresAt,
          cleanupAt,
          attempts: 0,
          lastSentAt: now,
        },
        $unset: {
          proofHash: 1,
          proofExpiresAt: 1,
        },
      },
      {
        upsert: true,
        new: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      }
    );

    if (!record) {
      throw new Error('PASSWORD_CHANGE_CODE_REQUEST_FAILED');
    }
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new Error('PASSWORD_CHANGE_CODE_COOLDOWN');
    }
    throw error;
  }

  try {
    await sendPasswordChangeVerificationEmail(
      email,
      code,
      CODE_EXPIRY_MINUTES
    );
  } catch (error) {
    await PasswordChangeVerification.updateOne(
      { user: userObjectId, codeHash },
      { $unset: { codeHash: 1 }, $set: { cleanupAt: new Date() } }
    );
    throw error;
  }
}

export async function verifyPasswordChangeCode(
  userId: string,
  code: string
): Promise<string | null> {
  if (!/^\d{6}$/.test(code)) {
    return null;
  }

  const userObjectId = new Types.ObjectId(userId);
  const now = new Date();

  const record = await PasswordChangeVerification.findOne({
    user: userObjectId,
    expiresAt: { $gt: now },
    attempts: { $lt: MAX_ATTEMPTS },
    codeHash: { $exists: true },
  }).select('+codeHash');

  if (!record?.codeHash) {
    return null;
  }

  const candidateHash = hashValue('password-change-code', code);

  if (!hashesMatch(record.codeHash, candidateHash)) {
    await PasswordChangeVerification.updateOne(
      {
        _id: record._id,
        codeHash: record.codeHash,
        attempts: { $lt: MAX_ATTEMPTS },
      },
      { $inc: { attempts: 1 } }
    );
    return null;
  }

  const proof = randomBytes(32).toString('hex');
  const proofHash = hashValue('password-change-proof', proof);
  const proofExpiresAt = new Date(
    now.getTime() + PROOF_EXPIRY_MINUTES * 60 * 1000
  );
  const cleanupAt = new Date(
    proofExpiresAt.getTime() + 5 * 60 * 1000
  );

  const updated = await PasswordChangeVerification.updateOne(
    {
      _id: record._id,
      user: userObjectId,
      codeHash: record.codeHash,
      expiresAt: { $gt: now },
      attempts: { $lt: MAX_ATTEMPTS },
    },
    {
      $set: { proofHash, proofExpiresAt, cleanupAt },
      $unset: { codeHash: 1 },
    }
  );

  return updated.modifiedCount === 1 ? proof : null;
}

export async function isPasswordChangeProofValid(
  userId: string,
  proof: string
): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/i.test(proof)) {
    return false;
  }

  const userObjectId = new Types.ObjectId(userId);
  const proofHash = hashValue('password-change-proof', proof);

  const record = await PasswordChangeVerification.exists({
    user: userObjectId,
    proofHash,
    proofExpiresAt: { $gt: new Date() },
  });

  return Boolean(record);
}

export async function consumePasswordChangeProof(
  userId: string,
  proof: string
): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/i.test(proof)) {
    return false;
  }

  const userObjectId = new Types.ObjectId(userId);
  const proofHash = hashValue('password-change-proof', proof);

  const consumed = await PasswordChangeVerification.findOneAndDelete({
    user: userObjectId,
    proofHash,
    proofExpiresAt: { $gt: new Date() },
  });

  return Boolean(consumed);
}
