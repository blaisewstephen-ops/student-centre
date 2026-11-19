import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { DecodedIdToken } from 'firebase-admin/auth';

import {
  createRequireAuth,
  createRequireAuthOrFirebaseAccount,
  createRequireFirebaseAccount,
  createRequireFirebaseToken,
  type AuthDependencies,
  type AuthUser,
} from '../../src/middleware/auth.middleware';
import { FirebaseAuthError } from '../../src/services/firebase-auth.service';

const MONGO_ID = '507f1f77bcf86cd799439011';
const FIREBASE_UID = 'firebase-uid';
const TEST_SECRET = 'test-secret';

const verifiedUser: AuthUser = {
  _id: { toString: () => MONGO_ID },
  isVerified: true,
  authVersion: 2,
};

const decodedFirebaseToken = {
  uid: FIREBASE_UID,
  email: 'user@example.com',
  email_verified: true,
} as unknown as DecodedIdToken;

function createDependencies(
  overrides: Partial<AuthDependencies> = {}
): AuthDependencies {
  return {
    authMode: 'legacy',
    verifyLegacyToken: () => ({ userId: MONGO_ID, tokenVersion: 2 }),
    verifyFirebaseToken: async () => decodedFirebaseToken,
    findUserById: async () => verifiedUser,
    findUserByFirebaseUid: async () => verifiedUser,
    ...overrides,
  };
}

function createHarness() {
  let statusCode = 200;
  let body: unknown;
  let nextCalled = false;

  const res = {
    status(code: number) {
      statusCode = code;
    },
    json(payload: unknown) {
      body = payload;
    },
  } as unknown as Response;

  const next = () => {
    nextCalled = true;
  };

  return {
    res,
    next,
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
    get nextCalled() {
      return nextCalled;
    },
  };
}

function createRequest(token?: string): Request {
  return {
    headers: token
      ? { authorization: `Bearer ${token}` }
      : {},
  } as Request;
}

function createLegacyToken(): string {
  return jwt.sign(
    { userId: MONGO_ID, tokenVersion: 2 },
    TEST_SECRET
  );
}

function createFirebaseToken(): string {
  return jwt.sign(
    {
      sub: FIREBASE_UID,
      aud: 'test-project',
      iss: 'https://securetoken.google.com/test-project',
      email_verified: true,
    },
    TEST_SECRET
  );
}

test('rejects a request without a bearer token', async () => {
  const harness = createHarness();

  await createRequireAuth(createDependencies())(
    createRequest(),
    harness.res,
    harness.next
  );

  assert.equal(harness.statusCode, 401);
  assert.deepEqual(harness.body, { message: 'Authentication required' });
  assert.equal(harness.nextCalled, false);
});

test('authenticates a valid legacy token', async () => {
  const harness = createHarness();
  const req = createRequest(createLegacyToken());

  await createRequireAuth(createDependencies())(req, harness.res, harness.next);

  assert.equal(harness.nextCalled, true);
  assert.deepEqual(req.user, { userId: MONGO_ID });
});

test('rejects an unverified legacy user', async () => {
  const harness = createHarness();

  await createRequireAuth(
    createDependencies({
      findUserById: async () => ({
        ...verifiedUser,
        isVerified: false,
      }),
    })
  )(createRequest(createLegacyToken()), harness.res, harness.next);

  assert.equal(harness.statusCode, 403);
  assert.deepEqual(harness.body, {
    message: 'Please verify your email before accessing this resource.',
    code: 'EMAIL_NOT_VERIFIED',
  });
  assert.equal(harness.nextCalled, false);
});

test('rejects a stale legacy session version', async () => {
  const harness = createHarness();

  await createRequireAuth(
    createDependencies({
      verifyLegacyToken: () => ({ userId: MONGO_ID, tokenVersion: 1 }),
    })
  )(createRequest(createLegacyToken()), harness.res, harness.next);

  assert.equal(harness.statusCode, 401);
  assert.deepEqual(harness.body, {
    message: 'Session expired. Please sign in again.',
  });
});

test('rejects an invalid legacy JWT', async () => {
  const harness = createHarness();

  await createRequireAuth(
    createDependencies({
      verifyLegacyToken: () => {
        throw new jwt.JsonWebTokenError('bad token');
      },
    })
  )(createRequest('not-a-jwt'), harness.res, harness.next);

  assert.equal(harness.statusCode, 401);
  assert.deepEqual(harness.body, {
    message: 'Invalid or expired token',
  });
});

test('authenticates a valid Firebase token and maps it to the Mongo user', async () => {
  const harness = createHarness();
  const req = createRequest('firebase-token');

  await createRequireAuth(
    createDependencies({ authMode: 'firebase' })
  )(req, harness.res, harness.next);

  assert.equal(harness.nextCalled, true);
  assert.deepEqual(req.user, {
    userId: MONGO_ID,
    firebaseUid: FIREBASE_UID,
  });
  assert.deepEqual(req.firebase, {
    uid: FIREBASE_UID,
    email: 'user@example.com',
    emailVerified: true,
  });
});

test('rejects a Firebase token whose email is unverified', async () => {
  const harness = createHarness();

  await createRequireAuth(
    createDependencies({
      authMode: 'firebase',
      verifyFirebaseToken: async () =>
        ({
          uid: FIREBASE_UID,
          email: 'user@example.com',
          email_verified: false,
        }) as unknown as DecodedIdToken,
    })
  )(createRequest('firebase-token'), harness.res, harness.next);

  assert.equal(harness.statusCode, 403);
  assert.deepEqual(harness.body, {
    message: 'Please verify your email before accessing this resource.',
    code: 'EMAIL_NOT_VERIFIED',
  });
});

test('returns 404 when a Firebase user has no Mongo profile', async () => {
  const harness = createHarness();

  await createRequireAuth(
    createDependencies({
      authMode: 'firebase',
      findUserByFirebaseUid: async () => null,
    })
  )(createRequest('firebase-token'), harness.res, harness.next);

  assert.equal(harness.statusCode, 404);
  assert.deepEqual(harness.body, {
    message: 'Profile not found',
    code: 'PROFILE_NOT_FOUND',
  });
});

test('returns 403 when the Mongo profile is unverified', async () => {
  const harness = createHarness();

  await createRequireAuth(
    createDependencies({
      authMode: 'firebase',
      findUserByFirebaseUid: async () => ({
        ...verifiedUser,
        isVerified: false,
      }),
    })
  )(createRequest('firebase-token'), harness.res, harness.next);

  assert.equal(harness.statusCode, 403);
  assert.deepEqual(harness.body, {
    message: 'Please verify your email before accessing this resource.',
    code: 'EMAIL_NOT_VERIFIED',
  });
});

test('maps FirebaseAuthError to its status and code', async () => {
  const harness = createHarness();

  await createRequireAuth(
    createDependencies({
      authMode: 'firebase',
      verifyFirebaseToken: async () => {
        throw new FirebaseAuthError(
          'SESSION_REVOKED',
          401,
          'Session expired. Please sign in again.'
        );
      },
    })
  )(createRequest('firebase-token'), harness.res, harness.next);

  assert.equal(harness.statusCode, 401);
  assert.deepEqual(harness.body, {
    message: 'Session expired. Please sign in again.',
    code: 'SESSION_REVOKED',
  });
});

test('returns 500 for an unexpected Firebase verification failure', async () => {
  const harness = createHarness();

  await createRequireAuth(
    createDependencies({
      authMode: 'firebase',
      verifyFirebaseToken: async () => {
        throw new Error('unexpected');
      },
    })
  )(createRequest('firebase-token'), harness.res, harness.next);

  assert.equal(harness.statusCode, 500);
  assert.deepEqual(harness.body, {
    message: 'Authentication service temporarily unavailable',
  });
});

test('dual mode routes legacy tokens to the legacy verifier', async () => {
  const harness = createHarness();
  let legacyCalls = 0;
  let firebaseCalls = 0;

  await createRequireAuth(
    createDependencies({
      authMode: 'dual',
      verifyLegacyToken: () => {
        legacyCalls += 1;
        return { userId: MONGO_ID, tokenVersion: 2 };
      },
      verifyFirebaseToken: async () => {
        firebaseCalls += 1;
        return decodedFirebaseToken;
      },
    })
  )(createRequest(createLegacyToken()), harness.res, harness.next);

  assert.equal(legacyCalls, 1);
  assert.equal(firebaseCalls, 0);
  assert.equal(harness.nextCalled, true);
});

test('dual mode routes Firebase tokens to the Firebase verifier', async () => {
  const harness = createHarness();
  let legacyCalls = 0;
  let firebaseCalls = 0;

  await createRequireAuth(
    createDependencies({
      authMode: 'dual',
      verifyLegacyToken: () => {
        legacyCalls += 1;
        return { userId: MONGO_ID, tokenVersion: 2 };
      },
      verifyFirebaseToken: async () => {
        firebaseCalls += 1;
        return decodedFirebaseToken;
      },
    })
  )(createRequest(createFirebaseToken()), harness.res, harness.next);

  assert.equal(legacyCalls, 0);
  assert.equal(firebaseCalls, 1);
  assert.equal(harness.nextCalled, true);
});

test('dual mode rejects tokens that are neither legacy nor Firebase', async () => {
  const harness = createHarness();

  await createRequireAuth(createDependencies({ authMode: 'dual' }))(
    createRequest('not-a-jwt'),
    harness.res,
    harness.next
  );

  assert.equal(harness.statusCode, 401);
  assert.deepEqual(harness.body, {
    message: 'Invalid or expired token',
  });
});

test('Firebase token auth allows unverified tokens and skips the Mongo lookup', async () => {
  const harness = createHarness();
  const req = createRequest('firebase-token');
  let accountLookups = 0;

  await createRequireFirebaseToken(
    createDependencies({
      verifyFirebaseToken: async () =>
        ({
          uid: FIREBASE_UID,
          email: 'user@example.com',
          email_verified: false,
        }) as unknown as DecodedIdToken,
      findUserByFirebaseUid: async () => {
        accountLookups += 1;
        return verifiedUser;
      },
    })
  )(req, harness.res, harness.next);

  assert.equal(harness.nextCalled, true);
  assert.equal(accountLookups, 0);
  assert.deepEqual(req.firebase, {
    uid: FIREBASE_UID,
    email: 'user@example.com',
    emailVerified: false,
  });
  assert.equal(req.user, undefined);
});

test('Firebase token auth still requires a bearer token', async () => {
  const harness = createHarness();

  await createRequireFirebaseToken(createDependencies())(
    createRequest(),
    harness.res,
    harness.next
  );

  assert.equal(harness.statusCode, 401);
  assert.equal(harness.nextCalled, false);
});

test('Firebase account auth admits unverified profiles', async () => {
  const harness = createHarness();
  const req = createRequest('firebase-token');

  await createRequireFirebaseAccount(
    createDependencies({
      findUserByFirebaseUid: async () => ({
        ...verifiedUser,
        isVerified: false,
      }),
    })
  )(req, harness.res, harness.next);

  assert.equal(harness.nextCalled, true);
  assert.deepEqual(req.user, {
    userId: MONGO_ID,
    firebaseUid: FIREBASE_UID,
  });
  assert.equal(req.firebase?.emailVerified, true);
});

test('Firebase account auth returns 404 without a Mongo profile', async () => {
  const harness = createHarness();

  await createRequireFirebaseAccount(
    createDependencies({ findUserByFirebaseUid: async () => null })
  )(createRequest('firebase-token'), harness.res, harness.next);

  assert.equal(harness.statusCode, 404);
  assert.deepEqual(harness.body, {
    message: 'Profile not found',
    code: 'PROFILE_NOT_FOUND',
  });
});

test('me-style auth keeps legacy sessions strict but relaxes Firebase verification', async () => {
  const legacyHarness = createHarness();

  await createRequireAuthOrFirebaseAccount(
    createDependencies({
      authMode: 'dual',
      findUserById: async () => ({ ...verifiedUser, isVerified: false }),
    })
  )(createRequest(createLegacyToken()), legacyHarness.res, legacyHarness.next);

  assert.equal(legacyHarness.statusCode, 403);
  assert.equal(legacyHarness.nextCalled, false);

  const firebaseHarness = createHarness();

  await createRequireAuthOrFirebaseAccount(
    createDependencies({
      authMode: 'dual',
      verifyFirebaseToken: async () =>
        ({
          uid: FIREBASE_UID,
          email: 'user@example.com',
          email_verified: false,
        }) as unknown as DecodedIdToken,
      findUserByFirebaseUid: async () => ({
        ...verifiedUser,
        isVerified: false,
      }),
    })
  )(createRequest(createFirebaseToken()), firebaseHarness.res, firebaseHarness.next);

  assert.equal(firebaseHarness.nextCalled, true);
});
