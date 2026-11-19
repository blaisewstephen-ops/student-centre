import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isUsernameAvailable,
  markAccountEmailVerified,
  registerFirebaseProfile,
  RegistrationError,
  type FirebaseUserRepository,
  type RegistrationUser,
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
    create: async () => createUser(),
    markEmailVerified: async () => createUser({ isVerified: true }),
    ...overrides,
  };
}

function duplicateKeyError(keyPattern: Record<string, unknown>): Error {
  return Object.assign(new Error('E11000 duplicate key'), {
    code: 11000,
    keyPattern,
  });
}

const baseInput = {
  firebaseUid: FIREBASE_UID,
  email: 'alice@example.com',
  emailVerified: false,
  username: 'alice',
  displayName: 'Alice',
};

test('creates a profile from token-derived identity', async () => {
  let created: unknown;

  const result = await registerFirebaseProfile(baseInput, createRepository({
    create: async (data) => {
      created = data;
      return createUser();
    },
  }));

  assert.deepEqual(created, {
    firebaseUid: FIREBASE_UID,
    email: 'alice@example.com',
    username: 'alice',
    displayName: 'Alice',
    isVerified: false,
  });
  assert.equal(result.created, true);
});

test('mirrors email verification into the new Mongo profile', async () => {
  let created: { isVerified?: boolean } = {};

  await registerFirebaseProfile(
    { ...baseInput, emailVerified: true },
    createRepository({
      create: async (data) => {
        created = data;
        return createUser({ isVerified: data.isVerified });
      },
    })
  );

  assert.equal(created.isVerified, true);
});

test('is idempotent for the same Firebase UID', async () => {
  const existing = createUser({ username: 'existing' });
  let emailLookups = 0;
  let creates = 0;

  const result = await registerFirebaseProfile(
    baseInput,
    createRepository({
      findByFirebaseUid: async () => existing,
      findByEmail: async () => {
        emailLookups += 1;
        return null;
      },
      create: async () => {
        creates += 1;
        return createUser();
      },
    })
  );

  assert.equal(result.user, existing);
  assert.equal(result.created, false);
  assert.equal(emailLookups, 0);
  assert.equal(creates, 0);
});

test('blocks registration when the email already has a Mongo profile', async () => {
  await assert.rejects(
    () =>
      registerFirebaseProfile(
        baseInput,
        createRepository({ findByEmail: async () => createUser() })
      ),
    (error: unknown) => {
      assert.ok(error instanceof RegistrationError);
      assert.equal(error.code, 'ACCOUNT_LINK_REQUIRED');
      assert.equal(error.status, 409);
      return true;
    }
  );
});

test('rejects a username that is already taken', async () => {
  await assert.rejects(
    () =>
      registerFirebaseProfile(
        baseInput,
        createRepository({ findByUsername: async () => createUser() })
      ),
    (error: unknown) => {
      assert.ok(error instanceof RegistrationError);
      assert.equal(error.code, 'USERNAME_TAKEN');
      return true;
    }
  );
});

test('maps a duplicate username race to USERNAME_TAKEN', async () => {
  await assert.rejects(
    () =>
      registerFirebaseProfile(
        baseInput,
        createRepository({
          create: async () => {
            throw duplicateKeyError({ username: 1 });
          },
        })
      ),
    (error: unknown) => {
      assert.ok(error instanceof RegistrationError);
      assert.equal(error.code, 'USERNAME_TAKEN');
      return true;
    }
  );
});

test('maps a duplicate Firebase UID race to the existing profile', async () => {
  const raced = createUser();

  await assert.rejects(
    () =>
      registerFirebaseProfile(
        baseInput,
        createRepository({
          findByFirebaseUid: async () => null,
          create: async () => {
            throw duplicateKeyError({ firebaseUid: 1 });
          },
        })
      ),
    (error: unknown) => {
      assert.ok(error instanceof RegistrationError);
      assert.equal(error.code, 'REGISTRATION_CONFLICT');
      return true;
    }
  );

  const racedResult = await registerFirebaseProfile(
    baseInput,
    createRepository({
      findByFirebaseUid: async () => raced,
      create: async () => {
        throw duplicateKeyError({ firebaseUid: 1 });
      },
      findByEmail: async () => null,
    })
  );

  assert.equal(racedResult.user, raced);
  assert.equal(racedResult.created, false);
});

test('maps a duplicate email race to ACCOUNT_LINK_REQUIRED', async () => {
  await assert.rejects(
    () =>
      registerFirebaseProfile(
        baseInput,
        createRepository({
          create: async () => {
            throw duplicateKeyError({ email: 1 });
          },
        })
      ),
    (error: unknown) => {
      assert.ok(error instanceof RegistrationError);
      assert.equal(error.code, 'ACCOUNT_LINK_REQUIRED');
      return true;
    }
  );
});

test('rethrows unrelated creation failures', async () => {
  const failure = new Error('database offline');

  await assert.rejects(
    () =>
      registerFirebaseProfile(
        baseInput,
        createRepository({
          create: async () => {
            throw failure;
          },
        })
      ),
    (error: unknown) => error === failure
  );
});

test('reports username availability', async () => {
  assert.equal(
    await isUsernameAvailable('free', createRepository()),
    true
  );
  assert.equal(
    await isUsernameAvailable(
      'taken',
      createRepository({ findByUsername: async () => createUser() })
    ),
    false
  );
});

test('marks a profile email as verified through the repository', async () => {
  let receivedUserId = '';
  const verified = createUser({ isVerified: true });

  const result = await markAccountEmailVerified(
    MONGO_ID,
    createRepository({
      markEmailVerified: async (userId) => {
        receivedUserId = userId;
        return verified;
      },
    })
  );

  assert.equal(receivedUserId, MONGO_ID);
  assert.equal(result, verified);
});
