import assert from 'node:assert/strict';
import test from 'node:test';
import { Types } from 'mongoose';

import {
  buildImportRecords,
  parseMigrationArgs,
  validateBcryptHash,
  type MigrationUser,
} from '../../src/scripts/migrate-firebase-users';

const VALID_HASH = '$2b$12$' + 'a'.repeat(53);
const FIRST_ID = '507f1f77bcf86cd799439011';
const SECOND_ID = '507f1f77bcf86cd799439012';

function createUser(overrides: Partial<MigrationUser> = {}): MigrationUser {
  return {
    _id: new Types.ObjectId(FIRST_ID),
    email: 'Alice@Example.com',
    username: 'alice',
    displayName: 'Alice',
    isVerified: true,
    passwordHash: VALID_HASH,
    ...overrides,
  };
}

test('accepts the bcrypt hash formats Firebase can import', () => {
  for (const prefix of ['$2a$', '$2b$', '$2y$']) {
    assert.deepEqual(validateBcryptHash(prefix + '12$' + 'a'.repeat(53)), {
      valid: true,
    });
  }
});

test('rejects missing, malformed, and unusually cheap hashes', () => {
  assert.equal(validateBcryptHash(undefined).valid, false);
  assert.equal(validateBcryptHash('plaintext').valid, false);
  assert.equal(validateBcryptHash(VALID_HASH.slice(0, -1)).valid, false);
  assert.equal(validateBcryptHash('$2b$09$' + 'a'.repeat(53)).valid, false);
  assert.equal(validateBcryptHash('$2b$16$' + 'a'.repeat(53)).valid, false);
});

test('builds deterministic records with base64 hashes', () => {
  const { records, skipped } = buildImportRecords([createUser()]);

  assert.equal(skipped.length, 0);
  assert.equal(records.length, 1);
  assert.equal(records[0].uid, FIRST_ID);
  assert.equal(records[0].email, 'alice@example.com');
  assert.equal(records[0].emailVerified, true);
  assert.equal(records[0].passwordHash?.toString('utf8'), VALID_HASH);
});

test('skips linked, duplicate, incomplete, and unsupported accounts', () => {
  const { records, skipped } = buildImportRecords([
    createUser(),
    createUser({
      _id: new Types.ObjectId(SECOND_ID),
      email: 'alice@example.com',
    }),
    createUser({ _id: new Types.ObjectId(SECOND_ID), email: '' }),
    createUser({
      _id: new Types.ObjectId(SECOND_ID),
      email: 'bob@example.com',
      passwordHash: 'not-a-hash',
    }),
    createUser({
      _id: new Types.ObjectId(SECOND_ID),
      email: 'linked@example.com',
      firebaseUid: 'already-there',
    }),
  ]);

  assert.equal(records.length, 1);
  assert.deepEqual(
    skipped.map((item) => item.reason),
    [
      'duplicate-email',
      'missing-email',
      'unsupported-password-hash',
      'already-linked',
    ]
  );
});

test('parses safe defaults and explicit migration flags', () => {
  assert.deepEqual(parseMigrationArgs([]), {
    apply: false,
    limit: Number.POSITIVE_INFINITY,
    batch: 500,
    reportPath: null,
  });

  assert.deepEqual(
    parseMigrationArgs([
      '--apply',
      '--limit=10',
      '--batch=250',
      '--report=/tmp/report.json',
    ]),
    {
      apply: true,
      limit: 10,
      batch: 250,
      reportPath: '/tmp/report.json',
    }
  );

  assert.equal(parseMigrationArgs(['--dry-run']).apply, false);
});

test('rejects invalid or unknown migration arguments', () => {
  for (const args of [
    ['--limit=0'],
    ['--batch=1001'],
    ['--unknown'],
  ]) {
    assert.throws(() => parseMigrationArgs(args));
  }
});
