import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response } from 'express';

import { createFirebaseAuthController } from '../../src/controllers/firebase-auth.controller';
import type {
  FirebaseUserRepository,
  RegistrationUser,
} from '../../src/services/firebase-registration.service';

const MONGO_ID = '507f1f77bcf86cd799439011';
const FIREBASE_UID = 'firebase-uid';

function createUser(overrides: Partial<RegistrationUser> = {}): RegistrationUser {
  return {
    _id: { toString: () => MONGO_ID },
    username: 'alice',
    email: 'alice@example.com',
    displayName: 'Alice',
    status: 'offline',
    lastSeen: new Date('2026-01-01T00:00:00.000Z'),
    isVerified: false,
    onboardingComplete: false,
    ...overrides,
  };
}

function createRepository(
  overrides: Partial<FirebaseUserRepository> = {}
): FirebaseUserRepository {
  return {
    findByFirebaseUid: async () => null,
    findByEmail: async () => null,
    findByUsername: async () => null,
    create: async (data) =>
      createUser({
        username: data.username,
        email: data.email,
        displayName: data.displayName,
        isVerified: data.isVerified,
      }),
    markEmailVerified: async () => createUser({ isVerified: true }),
    ...overrides,
  };
}

function createHarness() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };

  return {
    res: res as unknown as Response,
    get statusCode() {
      return res.statusCode;
    },
    get body() {
      return res.body;
    },
  };
}

function createRegisterRequest(
  overrides: Record<string, unknown> = {}
): Request {
  return {
    firebase: {
      uid: FIREBASE_UID,
      email: 'alice@example.com',
      emailVerified: false,
    },
    body: { username: 'Alice', displayName: ' Alice ' },
    headers: {},
    ...overrides,
  } as unknown as Request;
}

test('creates a profile and returns the safe user shape', async () => {
  const harness = createHarness();

  await createFirebaseAuthController({ repository: createRepository() })
    .registerFirebase(createRegisterRequest(), harness.res);

  assert.equal(harness.statusCode, 201);

  const body = harness.body as { user: Record<string, unknown> };
  assert.equal(body.user.id, MONGO_ID);
  assert.equal(body.user.username, 'alice');
  assert.equal(body.user.isVerified, false);
  assert.equal('firebaseUid' in body.user, false);
  assert.equal('passwordHash' in body.user, false);
});

test('ignores identity fields supplied in the body', async () => {
  let created: { firebaseUid?: string; email?: string } = {};

  await createFirebaseAuthController({
    repository: createRepository({
      create: async (data) => {
        created = data;
        return createUser();
      },
    }),
  }).registerFirebase(
    createRegisterRequest({
      body: {
        username: 'alice',
        displayName: 'Alice',
        email: 'attacker@example.com',
        password: 'Password1',
        uid: 'attacker-uid',
        firebaseUid: 'attacker-uid',
      },
    }),
    createHarness().res
  );

  assert.equal(created.firebaseUid, FIREBASE_UID);
  assert.equal(created.email, 'alice@example.com');
});

test('returns 200 for an idempotent repeat registration', async () => {
  const harness = createHarness();

  await createFirebaseAuthController({
    repository: createRepository({
      findByFirebaseUid: async () => createUser(),
    }),
  }).registerFirebase(createRegisterRequest(), harness.res);

  assert.equal(harness.statusCode, 200);
});

test('returns 409 when the email already belongs to a profile', async () => {
  const harness = createHarness();

  await createFirebaseAuthController({
    repository: createRepository({
      findByEmail: async () => createUser(),
    }),
  }).registerFirebase(createRegisterRequest(), harness.res);

  assert.equal(harness.statusCode, 409);
  assert.deepEqual(harness.body, {
    message: 'An account already exists for this email. Please sign in or contact support.',
    code: 'ACCOUNT_LINK_REQUIRED',
  });
});

test('returns 409 when the username is taken', async () => {
  const harness = createHarness();

  await createFirebaseAuthController({
    repository: createRepository({
      findByUsername: async () => createUser(),
    }),
  }).registerFirebase(createRegisterRequest(), harness.res);

  assert.equal(harness.statusCode, 409);
  assert.equal(
    (harness.body as { code?: string }).code,
    'USERNAME_TAKEN'
  );
});

test('rejects a missing Firebase context', async () => {
  const harness = createHarness();

  await createFirebaseAuthController({ repository: createRepository() })
    .registerFirebase(
      { body: {}, headers: {} } as unknown as Request,
      harness.res
    );

  assert.equal(harness.statusCode, 401);
});

test('rejects a token without an email address', async () => {
  const harness = createHarness();

  await createFirebaseAuthController({ repository: createRepository() })
    .registerFirebase(
      createRegisterRequest({
        firebase: { uid: FIREBASE_UID, emailVerified: false },
      }),
      harness.res
    );

  assert.equal(harness.statusCode, 400);
  assert.equal((harness.body as { code?: string }).code, 'EMAIL_REQUIRED');
});

test('rejects invalid username and display name input', async () => {
  for (const body of [
    { username: 'ab', displayName: 'Alice' },
    { username: 'bad name', displayName: 'Alice' },
    { username: 'alice', displayName: '' },
    { username: 'alice', displayName: 'x'.repeat(51) },
  ]) {
    const harness = createHarness();

    await createFirebaseAuthController({ repository: createRepository() })
      .registerFirebase(
        createRegisterRequest({ body }),
        harness.res
      );

    assert.equal(harness.statusCode, 400);
  }
});

test('returns 500 on unexpected registration failures', async () => {
  const harness = createHarness();

  await createFirebaseAuthController({
    repository: createRepository({
      create: async () => {
        throw new Error('database offline');
      },
    }),
  }).registerFirebase(createRegisterRequest(), harness.res);

  assert.equal(harness.statusCode, 500);
  assert.deepEqual(harness.body, { message: 'Registration failed' });
});

test('syncs a verified email into the Mongo profile', async () => {
  const harness = createHarness();

  await createFirebaseAuthController({ repository: createRepository() })
    .syncEmailVerification(
      {
        firebase: {
          uid: FIREBASE_UID,
          email: 'alice@example.com',
          emailVerified: true,
        },
        user: { userId: MONGO_ID, firebaseUid: FIREBASE_UID },
      } as unknown as Request,
      harness.res
    );

  assert.equal(harness.statusCode, 200);
  assert.equal(
    (harness.body as { user: { isVerified: boolean } }).user.isVerified,
    true
  );
});

test('refuses to sync while the token email is unverified', async () => {
  const harness = createHarness();

  await createFirebaseAuthController({ repository: createRepository() })
    .syncEmailVerification(
      {
        firebase: {
          uid: FIREBASE_UID,
          email: 'alice@example.com',
          emailVerified: false,
        },
        user: { userId: MONGO_ID },
      } as unknown as Request,
      harness.res
    );

  assert.equal(harness.statusCode, 403);
  assert.equal((harness.body as { code?: string }).code, 'EMAIL_NOT_VERIFIED');
});

test('returns 404 when the profile disappears during sync', async () => {
  const harness = createHarness();

  await createFirebaseAuthController({
    repository: createRepository({ markEmailVerified: async () => null }),
  }).syncEmailVerification(
    {
      firebase: {
        uid: FIREBASE_UID,
        email: 'alice@example.com',
        emailVerified: true,
      },
      user: { userId: MONGO_ID },
    } as unknown as Request,
    harness.res
  );

  assert.equal(harness.statusCode, 404);
});

test('reports normalized username availability', async () => {
  const harness = createHarness();
  let checked = '';

  await createFirebaseAuthController({
    repository: createRepository({
      findByUsername: async (username) => {
        checked = username;
        return null;
      },
    }),
  }).checkUsernameAvailability(
    { query: { username: ' Free_User ' } } as unknown as Request,
    harness.res
  );

  assert.equal(checked, 'free_user');
  assert.equal(harness.statusCode, 200);
  assert.deepEqual(harness.body, {
    username: 'free_user',
    available: true,
  });
});

test('rejects a malformed username availability query', async () => {
  for (const query of [{}, { username: 'ab' }, { username: ['alice'] }]) {
    const harness = createHarness();

    await createFirebaseAuthController({ repository: createRepository() })
      .checkUsernameAvailability(
        { query } as unknown as Request,
        harness.res
      );

    assert.equal(harness.statusCode, 400);
  }
});

test('resolves an email identifier to the account email', async () => {
  const harness = createHarness();
  let lookedUp = '';

  await createFirebaseAuthController({
    repository: createRepository({
      findByEmail: async (email) => {
        lookedUp = email;
        return createUser({ email });
      },
    }),
  }).resolveIdentifier(
    { body: { identifier: ' Alice@Example.com ' } } as unknown as Request,
    harness.res
  );

  assert.equal(lookedUp, 'alice@example.com');
  assert.equal(harness.statusCode, 200);
  assert.deepEqual(harness.body, { email: 'alice@example.com' });
});

test('resolves a username identifier without exposing profile data', async () => {
  const harness = createHarness();

  await createFirebaseAuthController({
    repository: createRepository({
      findByUsername: async (username) =>
        username === 'alice' ? createUser() : null,
    }),
  }).resolveIdentifier(
    { body: { identifier: ' Alice ' } } as unknown as Request,
    harness.res
  );

  assert.equal(harness.statusCode, 200);
  assert.deepEqual(harness.body, { email: 'alice@example.com' });
});

test('returns a uniform response for unknown identifiers', async () => {
  const harness = createHarness();

  await createFirebaseAuthController({ repository: createRepository() })
    .resolveIdentifier(
      { body: { identifier: 'nobody@example.com' } } as unknown as Request,
      harness.res
    );

  assert.equal(harness.statusCode, 200);
  assert.deepEqual(harness.body, { email: null });
});

test('rejects a missing or malformed identifier', async () => {
  for (const body of [{}, { identifier: '   ' }, { identifier: 42 }]) {
    const harness = createHarness();

    await createFirebaseAuthController({ repository: createRepository() })
      .resolveIdentifier({ body } as unknown as Request, harness.res);

    assert.equal(harness.statusCode, 400);
  }
});
