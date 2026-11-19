import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import type { DecodedIdToken } from 'firebase-admin/auth';

import {
  createSocketAuthMiddleware,
  type AuthenticatedSocket,
} from '../../src/sockets/socketAuth.middleware';
import type {
  AuthDependencies,
  AuthUser,
} from '../../src/services/auth-dependencies';
import { FirebaseAuthError } from '../../src/services/firebase-auth.errors';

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

function createSocket(token?: string): AuthenticatedSocket {
  return {
    handshake: { auth: token === undefined ? {} : { token } },
  } as unknown as AuthenticatedSocket;
}

function runMiddleware(
  deps: AuthDependencies,
  socket: AuthenticatedSocket
): Promise<Error | undefined> {
  return new Promise((resolve) => {
    createSocketAuthMiddleware(deps)(socket, (error) => resolve(error))
      .catch((error) => resolve(error as Error));
  });
}

function createLegacyToken(): string {
  return jwt.sign({ userId: MONGO_ID, tokenVersion: 2 }, TEST_SECRET);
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

test('rejects a handshake without a token', async () => {
  const error = await runMiddleware(createDependencies(), createSocket());

  assert.equal(error?.message, 'Authentication required');
});

test('rejects an empty handshake token', async () => {
  const error = await runMiddleware(
    createDependencies(),
    createSocket('   ')
  );

  assert.equal(error?.message, 'Authentication required');
});

test('authenticates a legacy token and keeps the Mongo ID', async () => {
  const socket = createSocket(createLegacyToken());
  const error = await runMiddleware(createDependencies(), socket);

  assert.equal(error, undefined);
  assert.equal(socket.userId, MONGO_ID);
  assert.equal(socket.firebaseUid, undefined);
});

test('rejects an unverified legacy user', async () => {
  const error = await runMiddleware(
    createDependencies({
      findUserById: async () => ({ ...verifiedUser, isVerified: false }),
    }),
    createSocket(createLegacyToken())
  );

  assert.equal(error?.message, 'EMAIL_NOT_VERIFIED');
});

test('rejects a stale legacy session version', async () => {
  const error = await runMiddleware(
    createDependencies({
      verifyLegacyToken: () => ({ userId: MONGO_ID, tokenVersion: 1 }),
    }),
    createSocket(createLegacyToken())
  );

  assert.equal(error?.message, 'Invalid or expired token');
});

test('rejects a malformed legacy JWT', async () => {
  const error = await runMiddleware(
    createDependencies({
      verifyLegacyToken: () => {
        throw new jwt.JsonWebTokenError('bad token');
      },
    }),
    createSocket('not-a-jwt')
  );

  assert.equal(error?.message, 'Invalid or expired token');
});

test('authenticates a Firebase token in firebase mode', async () => {
  const socket = createSocket('firebase-token');
  let receivedCheckRevoked: boolean | undefined;

  const error = await runMiddleware(
    createDependencies({
      authMode: 'firebase',
      verifyFirebaseToken: async (_token, checkRevoked) => {
        receivedCheckRevoked = checkRevoked;
        return decodedFirebaseToken;
      },
    }),
    socket
  );

  assert.equal(error, undefined);
  assert.equal(receivedCheckRevoked, true);
  assert.equal(socket.userId, MONGO_ID);
  assert.equal(socket.firebaseUid, FIREBASE_UID);
});

test('rejects a Firebase token with an unverified email', async () => {
  const error = await runMiddleware(
    createDependencies({
      authMode: 'firebase',
      verifyFirebaseToken: async () =>
        ({
          uid: FIREBASE_UID,
          email: 'user@example.com',
          email_verified: false,
        }) as unknown as DecodedIdToken,
    }),
    createSocket('firebase-token')
  );

  assert.equal(error?.message, 'EMAIL_NOT_VERIFIED');
});

test('rejects a Firebase token without a Mongo profile', async () => {
  const error = await runMiddleware(
    createDependencies({
      authMode: 'firebase',
      findUserByFirebaseUid: async () => null,
    }),
    createSocket('firebase-token')
  );

  assert.equal(error?.message, 'PROFILE_NOT_FOUND');
});

test('rejects a Firebase user whose Mongo profile is unverified', async () => {
  const error = await runMiddleware(
    createDependencies({
      authMode: 'firebase',
      findUserByFirebaseUid: async () => ({
        ...verifiedUser,
        isVerified: false,
      }),
    }),
    createSocket('firebase-token')
  );

  assert.equal(error?.message, 'EMAIL_NOT_VERIFIED');
});

test('surfaces Firebase token failures as stable error codes', async () => {
  for (const [code, message] of [
    ['TOKEN_EXPIRED', 'TOKEN_EXPIRED'],
    ['SESSION_REVOKED', 'SESSION_REVOKED'],
    ['INVALID_TOKEN', 'INVALID_TOKEN'],
  ] as const) {
    const error = await runMiddleware(
      createDependencies({
        authMode: 'firebase',
        verifyFirebaseToken: async () => {
          throw new FirebaseAuthError(code, 401, 'mapped');
        },
      }),
      createSocket('firebase-token')
    );

    assert.equal(error?.message, message);
  }
});

test('returns a generic error for unexpected verification failures', async () => {
  const error = await runMiddleware(
    createDependencies({
      authMode: 'firebase',
      verifyFirebaseToken: async () => {
        throw new Error('unexpected');
      },
    }),
    createSocket('firebase-token')
  );

  assert.equal(error?.message, 'Authentication service temporarily unavailable');
});

test('dual mode routes legacy tokens to the legacy verifier', async () => {
  let legacyCalls = 0;
  let firebaseCalls = 0;

  const error = await runMiddleware(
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
    }),
    createSocket(createLegacyToken())
  );

  assert.equal(error, undefined);
  assert.equal(legacyCalls, 1);
  assert.equal(firebaseCalls, 0);
});

test('dual mode routes Firebase tokens to the Firebase verifier', async () => {
  let legacyCalls = 0;
  let firebaseCalls = 0;
  const socket = createSocket(createFirebaseToken());

  const error = await runMiddleware(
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
    }),
    socket
  );

  assert.equal(error, undefined);
  assert.equal(legacyCalls, 0);
  assert.equal(firebaseCalls, 1);
  assert.equal(socket.userId, MONGO_ID);
  assert.equal(socket.firebaseUid, FIREBASE_UID);
});

test('dual mode rejects tokens from neither family', async () => {
  const foreignToken = jwt.sign(
    {
      sub: FIREBASE_UID,
      iss: 'https://securetoken.example.com/other-project',
    },
    TEST_SECRET
  );

  const error = await runMiddleware(
    createDependencies({ authMode: 'dual' }),
    createSocket(foreignToken)
  );

  assert.equal(error?.message, 'Invalid or expired token');
});
