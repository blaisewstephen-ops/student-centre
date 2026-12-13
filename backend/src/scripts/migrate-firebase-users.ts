/**
 * One-off migration: import existing Mongo users (bcrypt hashes included)
 * into Firebase Authentication and backfill `User.firebaseUid`.
 *
 * Usage (after `npm run build`):
 *   node dist/scripts/migrate-firebase-users.js --dry-run
 *   node dist/scripts/migrate-firebase-users.js --apply --limit=10
 *   node dist/scripts/migrate-firebase-users.js --apply --batch=500
 *
 * The script is idempotent: linked users are skipped, and backfills are
 * guarded by `firebaseUid: { $exists: false }`. It never logs or writes
 * password hashes.
 */
import path from 'path';
import fs from 'fs';
import mongoose, { Types } from 'mongoose';
import dotenv from 'dotenv';
import {
  applicationDefault,
  cert,
  initializeApp,
} from 'firebase-admin/app';
import { getAuth, type UserImportRecord } from 'firebase-admin/auth';

import { User } from '../models/User';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export interface MigrationUser {
  _id: Types.ObjectId;
  email?: string;
  username: string;
  displayName?: string;
  isVerified?: boolean;
  passwordHash?: string;
  firebaseUid?: string;
}

export interface ImportRecord extends UserImportRecord {
  uid: string;
}

export interface SkippedUser {
  id: string;
  email: string;
  reason: string;
}

export interface BuiltRecords {
  records: ImportRecord[];
  skipped: SkippedUser[];
}

export interface MigrationOptions {
  apply: boolean;
  limit: number;
  batch: number;
  reportPath: string | null;
}

const BCRYPT_PATTERN = /^\$2[aby]\$(\d{2})\$[./A-Za-z0-9]{53}$/;

/**
 * Firebase's BCRYPT import accepts `$2a$`, `$2b$`, and `$2y$` hashes. Reject
 * anything else rather than silently creating an account with no password.
 */
export function validateBcryptHash(
  hash: string | undefined
): { valid: boolean; reason?: string } {
  if (!hash) {
    return { valid: false, reason: 'missing-password-hash' };
  }

  const match = BCRYPT_PATTERN.exec(hash);

  if (!match) {
    return { valid: false, reason: 'unsupported-password-hash' };
  }

  const cost = Number(match[1]);

  if (!Number.isInteger(cost) || cost < 10 || cost > 15) {
    return { valid: false, reason: `unusual-bcrypt-cost-${cost}` };
  }

  return { valid: true };
}

/**
 * Builds deterministic import records. Using the Mongo `_id` as the Firebase
 * UID keeps the mapping unambiguous and makes the backfill trivial.
 */
export function buildImportRecords(users: MigrationUser[]): BuiltRecords {
  const records: ImportRecord[] = [];
  const skipped: SkippedUser[] = [];
  const seenEmails = new Set<string>();

  for (const user of users) {
    const id = user._id.toString();
    const email = user.email?.trim().toLowerCase() || '';
    const hashCheck = validateBcryptHash(user.passwordHash);

    if (user.firebaseUid) {
      skipped.push({ id, email, reason: 'already-linked' });
      continue;
    }

    if (!email) {
      skipped.push({ id, email, reason: 'missing-email' });
      continue;
    }

    if (seenEmails.has(email)) {
      skipped.push({ id, email, reason: 'duplicate-email' });
      continue;
    }

    if (!hashCheck.valid) {
      skipped.push({ id, email, reason: hashCheck.reason || 'invalid-hash' });
      continue;
    }

    seenEmails.add(email);

    records.push({
      uid: id,
      email,
      emailVerified: Boolean(user.isVerified),
      displayName: (user.displayName || user.username).slice(0, 100),
      // The Admin SDK base64-encodes this buffer for the import API.
      passwordHash: Buffer.from(user.passwordHash as string, 'utf8'),
    });
  }

  return { records, skipped };
}

export function parseMigrationArgs(argv: string[]): MigrationOptions {
  const options: MigrationOptions = {
    apply: false,
    limit: Number.POSITIVE_INFINITY,
    batch: 500,
    reportPath: null,
  };

  for (const arg of argv) {
    if (arg === '--apply') {
      options.apply = true;
      continue;
    }

    if (arg === '--dry-run') {
      options.apply = false;
      continue;
    }

    const [flag, rawValue] = arg.split('=');
    const value = rawValue?.trim();

    if (flag === '--limit' && value) {
      const limit = Number(value);
      if (!Number.isInteger(limit) || limit <= 0) {
        throw new Error('--limit must be a positive integer');
      }
      options.limit = limit;
      continue;
    }

    if (flag === '--batch' && value) {
      const batch = Number(value);
      if (!Number.isInteger(batch) || batch <= 0 || batch > 1000) {
        throw new Error('--batch must be between 1 and 1000');
      }
      options.batch = batch;
      continue;
    }

    if (flag === '--report' && value) {
      options.reportPath = value;
      continue;
    }

    throw new Error(`Unknown argument: ${arg}`);
  }

  return options;
}

function createAdminAuth() {
  const base64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64?.trim();

  if (base64) {
    const parsed = JSON.parse(Buffer.from(base64, 'base64').toString('utf8')) as {
      project_id?: string;
      client_email?: string;
      private_key?: string;
    };

    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
      throw new Error('Invalid FIREBASE_SERVICE_ACCOUNT_BASE64 payload.');
    }

    initializeApp({
      credential: cert({
        projectId: parsed.project_id,
        clientEmail: parsed.client_email,
        privateKey: parsed.private_key.replace(/\\n/g, '\n'),
      }),
    });

    return getAuth();
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (projectId && clientEmail && privateKey) {
    initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey: privateKey.replace(/\\n/g, '\n'),
      }),
    });

    return getAuth();
  }

  // Fall back to GOOGLE_APPLICATION_CREDENTIALS when running in Google Cloud.
  initializeApp({ credential: applicationDefault() });
  return getAuth();
}

async function loadCandidates(limit: number): Promise<MigrationUser[]> {
  const query = User.find({
    $or: [{ firebaseUid: { $exists: false } }, { firebaseUid: null }],
  })
    .select(
      '+passwordHash +firebaseUid email username displayName isVerified'
    )
    .sort({ _id: 1 });

  if (Number.isFinite(limit)) {
    query.limit(limit);
  }

  const users = await query.lean().exec();
  return users as unknown as MigrationUser[];
}

function writeReport(
  reportPath: string,
  report: Record<string, unknown>
): void {
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(`[migration] Report written to ${reportPath}`);
}

async function main(): Promise<void> {
  const options = parseMigrationArgs(process.argv.slice(2));
  const mongoUri = process.env.MONGO_URI;

  if (!mongoUri) {
    throw new Error('MONGO_URI is required.');
  }

  await mongoose.connect(mongoUri);

  try {
    const users = await loadCandidates(options.limit);
    const { records, skipped } = buildImportRecords(users);

    console.log(
      `[migration] Candidates: ${users.length}, importable: ${records.length}, skipped: ${skipped.length}`
    );

    if (skipped.length > 0) {
      for (const item of skipped.slice(0, 20)) {
        console.log(`[migration] skip ${item.email || item.id}: ${item.reason}`);
      }
      if (skipped.length > 20) {
        console.log(`[migration] ...and ${skipped.length - 20} more skipped.`);
      }
    }

    if (!options.apply) {
      console.log('[migration] Dry run only. Re-run with --apply to import.');
      return;
    }

    if (records.length === 0) {
      console.log('[migration] Nothing to import.');
      return;
    }

    const adminAuth = createAdminAuth();
    const failures: Array<{ email: string; error: string }> = [];
    let imported = 0;
    let backfilled = 0;

    for (let start = 0; start < records.length; start += options.batch) {
      const batch = records.slice(start, start + options.batch);
      const result = await adminAuth.importUsers(batch, {
        hash: { algorithm: 'BCRYPT' },
      });

      const failedIndexes = new Set(
        result.errors.map((item) => start + item.index)
      );

      for (const item of result.errors) {
        const record = records[start + item.index];
        failures.push({
          email: record?.email || 'unknown',
          error: item.error.message,
        });
      }

      const successes = batch
        .map((record, index) => ({
          record,
          index: start + index,
        }))
        .filter(({ index }) => !failedIndexes.has(index));

      if (successes.length > 0) {
        await User.bulkWrite(
          successes.map(({ record }) => ({
            updateOne: {
              filter: {
                _id: new Types.ObjectId(record.uid),
                firebaseUid: { $exists: false },
              },
              update: {
                $set: {
                  firebaseUid: record.uid,
                  legacyAuth: true,
                  authMigratedAt: new Date(),
                },
              },
            },
          })) as never
        );

        imported += successes.length;
        backfilled += successes.length;
      }

      console.log(
        `[migration] Batch ${Math.floor(start / options.batch) + 1}: imported ${successes.length}, failed ${result.errors.length}`
      );
    }

    console.log(
      `[migration] Complete: imported ${imported}, backfilled ${backfilled}, failed ${failures.length}, skipped ${skipped.length}`
    );

    const reportPath =
      options.reportPath ||
      path.resolve(process.cwd(), `migration-report-${Date.now()}.json`);

    writeReport(reportPath, {
      createdAt: new Date().toISOString(),
      candidates: users.length,
      importable: records.length,
      imported,
      backfilled,
      skipped,
      failures,
    });
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('[migration] Failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
