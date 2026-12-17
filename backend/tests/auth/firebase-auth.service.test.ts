import assert from 'node:assert/strict';
import test from 'node:test';
import type { DecodedIdToken } from 'firebase-admin/auth';

import {
  createFirebaseAuthService,
  FirebaseAuthError,
  mapFirebaseAuthError,
} from '../../src/services/firebase-auth.service';

const decodedToken = {
  uid: 'firebase-uid',
  email: 'user@example.com',
  email_verified: true,
} as unknown as DecodedIdToken;

function firebaseError(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code });
}

test('returns the decoded token and defaults to revocation checks', async () => {
  let receivedToken = '';
  let receivedCheckRevoked: boolean | undefined;

  const service = createFirebaseAuthService({
    async verifyIdToken(token, checkRevoked) {
      receivedToken = token;
      receivedCheckRevoked = checkRevoked;
      return decodedToken;
    },
  });

  assert.deepEqual(await service.verifyIdToken('token'), decodedToken);
  assert.equal(receivedToken, 'token');
  assert.equal(receivedCheckRevoked, true);
});

test('forwards an explicit revocation-check setting', async () => {
  let receivedCheckRevoked: boolean | undefined;

  const service = createFirebaseAuthService({
    async verifyIdToken(_token, checkRevoked) {
      receivedCheckRevoked = checkRevoked;
      return decodedToken;
    },
  });

  await service.verifyIdToken('token', false);
  assert.equal(receivedCheckRevoked, false);
});

test('maps expired tokens to a 401 TOKEN_EXPIRED error', async () => {
  const service = createFirebaseAuthService({
    async verifyIdToken() {
      throw firebaseError('auth/id-token-expired');
    },
  });

  await assert.rejects(
    () => service.verifyIdToken('token'),
    (error: unknown) => {
      assert.ok(error instanceof FirebaseAuthError);
      assert.equal(error.code, 'TOKEN_EXPIRED');
      assert.equal(error.status, 401);
      return true;
    }
  );
});

test('maps revoked tokens to a 401 SESSION_REVOKED error', async () => {
  const service = createFirebaseAuthService({
    async verifyIdToken() {
      throw firebaseError('auth/id-token-revoked');
    },
  });

  await assert.rejects(
    () => service.verifyIdToken('token'),
    (error: unknown) => {
      assert.ok(error instanceof FirebaseAuthError);
      assert.equal(error.code, 'SESSION_REVOKED');
      assert.equal(error.status, 401);
      return true;
    }
  );
});

test('maps malformed or disabled-account tokens to a 401 INVALID_TOKEN error', async () => {
  for (const code of [
    'auth/argument-error',
    'auth/invalid-id-token',
    'auth/invalid-credential',
    'auth/user-disabled',
  ]) {
    const mapped = mapFirebaseAuthError(firebaseError(code));
    assert.equal(mapped.code, 'INVALID_TOKEN');
    assert.equal(mapped.status, 401);
  }
});

test('maps an unknown user to a 503 AUTH_UNAVAILABLE error', () => {
  const mapped = mapFirebaseAuthError(firebaseError('auth/user-not-found'));

  assert.equal(mapped.code, 'AUTH_UNAVAILABLE');
  assert.equal(mapped.status, 503);
});

test('maps unexpected Admin SDK failures to a 503 AUTH_UNAVAILABLE error', async () => {
  const mapped = mapFirebaseAuthError(
    firebaseError('auth/internal-error')
  );

  assert.equal(mapped.code, 'AUTH_UNAVAILABLE');
  assert.equal(mapped.status, 503);
});

test('passes through an existing FirebaseAuthError', () => {
  const original = new FirebaseAuthError(
    'INVALID_TOKEN',
    401,
    'Invalid or expired token'
  );

  assert.equal(mapFirebaseAuthError(original), original);
});
