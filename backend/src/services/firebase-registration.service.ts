import { User } from '../models/User';

/** Fields needed to render a profile; never includes internal identity data. */
export interface RegistrationUser {
  _id: { toString(): string };
  username: string;
  email: string;
  displayName: string;
  avatarUrl?: string;
  bio?: string;
  status: string;
  lastSeen: Date;
  isVerified: boolean;
  onboardingComplete: boolean;
}

export interface NewRegistrationUser {
  firebaseUid: string;
  email: string;
  username: string;
  displayName: string;
  isVerified: boolean;
}

export interface FirebaseUserRepository {
  findByFirebaseUid(uid: string): Promise<RegistrationUser | null>;
  findByEmail(email: string): Promise<RegistrationUser | null>;
  findByUsername(username: string): Promise<RegistrationUser | null>;
  create(data: NewRegistrationUser): Promise<RegistrationUser>;
  markEmailVerified(userId: string): Promise<RegistrationUser | null>;
}

export type RegistrationErrorCode =
  | 'USERNAME_TAKEN'
  | 'ACCOUNT_LINK_REQUIRED'
  | 'REGISTRATION_CONFLICT';

export class RegistrationError extends Error {
  readonly code: RegistrationErrorCode;
  readonly status: number;

  constructor(code: RegistrationErrorCode, status: number, message: string) {
    super(message);
    this.name = 'RegistrationError';
    this.code = code;
    this.status = status;
  }
}

export interface FirebaseRegistrationInput {
  firebaseUid: string;
  email: string;
  emailVerified: boolean;
  username: string;
  displayName: string;
}

const USERNAME_TAKEN_MESSAGE = 'That username is already taken.';
const LINK_REQUIRED_MESSAGE =
  'An account already exists for this email. Please sign in or contact support.';

function duplicateKeyPattern(error: unknown): Record<string, unknown> | null {
  if (
    typeof error !== 'object' ||
    error === null ||
    !('code' in error) ||
    error.code !== 11000
  ) {
    return null;
  }

  const keyPattern = (error as { keyPattern?: unknown }).keyPattern;

  return typeof keyPattern === 'object' && keyPattern !== null
    ? (keyPattern as Record<string, unknown>)
    : {};
}

/**
 * Creates the Mongo profile for a verified Firebase identity.
 *
 * Idempotent: repeating the call for the same `firebaseUid` returns the
 * existing profile. Never creates a second profile for an email that is
 * already linked to a Mongo user; linkage is a separate, audited flow.
 */
export async function registerFirebaseProfile(
  input: FirebaseRegistrationInput,
  repository: FirebaseUserRepository
): Promise<{ user: RegistrationUser; created: boolean }> {
  const existing = await repository.findByFirebaseUid(input.firebaseUid);

  if (existing) {
    return { user: existing, created: false };
  }

  const emailOwner = await repository.findByEmail(input.email);
  if (emailOwner) {
    throw new RegistrationError('ACCOUNT_LINK_REQUIRED', 409, LINK_REQUIRED_MESSAGE);
  }

  const usernameOwner = await repository.findByUsername(input.username);
  if (usernameOwner) {
    throw new RegistrationError('USERNAME_TAKEN', 409, USERNAME_TAKEN_MESSAGE);
  }

  try {
    const user = await repository.create({
      firebaseUid: input.firebaseUid,
      email: input.email,
      username: input.username,
      displayName: input.displayName,
      // The Mongo gate mirrors the token; email-verification sync promotes it.
      isVerified: input.emailVerified,
    });

    return { user, created: true };
  } catch (error) {
    const keyPattern = duplicateKeyPattern(error);

    if (keyPattern) {
      // A concurrent request may have created the same profile first.
      const raced = await repository.findByFirebaseUid(input.firebaseUid);
      if (raced) {
        return { user: raced, created: false };
      }

      if ('username' in keyPattern) {
        throw new RegistrationError('USERNAME_TAKEN', 409, USERNAME_TAKEN_MESSAGE);
      }

      if ('email' in keyPattern) {
        throw new RegistrationError(
          'ACCOUNT_LINK_REQUIRED',
          409,
          LINK_REQUIRED_MESSAGE
        );
      }

      throw new RegistrationError(
        'REGISTRATION_CONFLICT',
        409,
        'Registration could not be completed. Please try again.'
      );
    }

    throw error;
  }
}

export async function isUsernameAvailable(
  username: string,
  repository: FirebaseUserRepository
): Promise<boolean> {
  return (await repository.findByUsername(username)) === null;
}

export async function markAccountEmailVerified(
  userId: string,
  repository: FirebaseUserRepository
): Promise<RegistrationUser | null> {
  return repository.markEmailVerified(userId);
}

const PUBLIC_FIELDS =
  'username email displayName avatarUrl bio status lastSeen isVerified onboardingComplete';

export function createDefaultFirebaseUserRepository(): FirebaseUserRepository {
  return {
    findByFirebaseUid: (uid) =>
      User.findOne({ firebaseUid: uid })
        .select(PUBLIC_FIELDS)
        .lean()
        .exec() as unknown as Promise<RegistrationUser | null>,
    findByEmail: (email) =>
      User.findOne({ email })
        .select(PUBLIC_FIELDS)
        .lean()
        .exec() as unknown as Promise<RegistrationUser | null>,
    findByUsername: (username) =>
      User.findOne({ username })
        .select(PUBLIC_FIELDS)
        .lean()
        .exec() as unknown as Promise<RegistrationUser | null>,
    create: (data) =>
      User.create(data) as unknown as Promise<RegistrationUser>,
    markEmailVerified: (userId) =>
      User.findByIdAndUpdate(
        userId,
        { $set: { isVerified: true } },
        { new: true }
      )
        .select(PUBLIC_FIELDS)
        .lean()
        .exec() as unknown as Promise<RegistrationUser | null>,
  };
}
