import { Request, Response } from 'express';

import { toSafeUser } from '../utils/safe-user';
import { isValidUsername } from '../utils/validators';
import {
  createDefaultFirebaseUserRepository,
  isUsernameAvailable,
  markAccountEmailVerified,
  registerFirebaseProfile,
  RegistrationError,
  type FirebaseUserRepository,
} from '../services/firebase-registration.service';

export interface FirebaseAuthControllerDeps {
  repository: FirebaseUserRepository;
}

function getBody(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === 'object'
    ? (req.body as Record<string, unknown>)
    : {};
}

function normalizeUsername(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const username = value.trim().toLowerCase();
  return isValidUsername(username) ? username : null;
}

export function createFirebaseAuthController(
  deps: FirebaseAuthControllerDeps = {
    repository: createDefaultFirebaseUserRepository(),
  }
) {
  const { repository } = deps;

  /**
   * POST /api/auth/register — Firebase mode.
   *
   * Identity (UID and email) comes exclusively from the verified ID token.
   * Any identity-shaped values in the body are ignored.
   */
  async function registerFirebase(req: Request, res: Response): Promise<void> {
    try {
      const firebase = req.firebase;

      if (!firebase) {
        res.status(401).json({ message: 'Authentication required' });
        return;
      }

      const email =
        typeof firebase.email === 'string'
          ? firebase.email.trim().toLowerCase()
          : '';

      if (!email) {
        res.status(400).json({
          message: 'This sign-in method does not provide an email address.',
          code: 'EMAIL_REQUIRED',
        });
        return;
      }

      const body = getBody(req);
      const username = normalizeUsername(body.username);
      const displayName =
        typeof body.displayName === 'string' ? body.displayName.trim() : '';

      if (!username) {
        res.status(400).json({
          message:
            'Username must be 3-30 characters, letters/numbers/underscores only',
        });
        return;
      }

      if (!displayName || displayName.length > 50) {
        res.status(400).json({
          message: 'Display name is required and must be 50 characters or fewer',
        });
        return;
      }

      const { user, created } = await registerFirebaseProfile(
        {
          firebaseUid: firebase.uid,
          email,
          emailVerified: firebase.emailVerified,
          username,
          displayName,
        },
        repository
      );

      res.status(created ? 201 : 200).json({ user: toSafeUser(user) });
    } catch (error) {
      if (error instanceof RegistrationError) {
        res.status(error.status).json({
          message: error.message,
          code: error.code,
        });
        return;
      }

      console.error('[Auth] Firebase registration error:', error);
      res.status(500).json({ message: 'Registration failed' });
    }
  }

  /**
   * POST /api/auth/verify-email/sync — promotes the Mongo profile once
   * Firebase reports the email as verified. Idempotent.
   */
  async function syncEmailVerification(
    req: Request,
    res: Response
  ): Promise<void> {
    try {
      const userId = req.user?.userId;

      if (!req.firebase || !userId) {
        res.status(401).json({ message: 'Authentication required' });
        return;
      }

      if (!req.firebase.emailVerified) {
        res.status(403).json({
          message: 'Please verify your email before accessing this resource.',
          code: 'EMAIL_NOT_VERIFIED',
        });
        return;
      }

      const user = await markAccountEmailVerified(userId, repository);

      if (!user) {
        res.status(404).json({
          message: 'Profile not found',
          code: 'PROFILE_NOT_FOUND',
        });
        return;
      }

      res.status(200).json({ user: toSafeUser(user) });
    } catch (error) {
      console.error('[Auth] Email verification sync error:', error);
      res.status(500).json({ message: 'Unable to sync verification state' });
    }
  }

  /**
   * POST /api/auth/resolve-identifier — maps a username or email to the
   * account email so the client can call Firebase's email/password sign-in.
   *
   * Returns the same shape whether or not an account exists, and never
   * returns profile data. Strict rate limiting reduces enumeration.
   */
  async function resolveIdentifier(req: Request, res: Response): Promise<void> {
    try {
      const body = getBody(req);
      const identifier =
        typeof body.identifier === 'string'
          ? body.identifier.trim().toLowerCase()
          : '';

      if (!identifier || identifier.length > 254) {
        res.status(400).json({
          message: 'Enter a valid email address or username.',
        });
        return;
      }

      const account = identifier.includes('@')
        ? await repository.findByEmail(identifier)
        : await repository.findByUsername(identifier);

      res.status(200).json({ email: account?.email ?? null });
    } catch (error) {
      console.error('[Auth] Identifier resolution error:', error);
      res.status(500).json({ message: 'Unable to resolve that account' });
    }
  }

  /**
   * GET /api/auth/username-available?username=... — preflight check.
   * The unique index remains the source of truth for races.
   */
  async function checkUsernameAvailability(
    req: Request,
    res: Response
  ): Promise<void> {
    try {
      const username = normalizeUsername(req.query.username);

      if (!username) {
        res.status(400).json({
          message:
            'Username must be 3-30 characters, letters/numbers/underscores only',
        });
        return;
      }

      const available = await isUsernameAvailable(username, repository);

      res.status(200).json({ username, available });
    } catch (error) {
      console.error('[Auth] Username availability error:', error);
      res.status(500).json({ message: 'Unable to check username availability' });
    }
  }

  return {
    registerFirebase,
    syncEmailVerification,
    checkUsernameAvailability,
    resolveIdentifier,
  };
}

let defaultController: ReturnType<typeof createFirebaseAuthController> | null =
  null;

function getDefaultController() {
  if (!defaultController) {
    defaultController = createFirebaseAuthController();
  }

  return defaultController;
}

export async function registerFirebase(
  req: Request,
  res: Response
): Promise<void> {
  await getDefaultController().registerFirebase(req, res);
}

export async function syncEmailVerification(
  req: Request,
  res: Response
): Promise<void> {
  await getDefaultController().syncEmailVerification(req, res);
}

export async function checkUsernameAvailability(
  req: Request,
  res: Response
): Promise<void> {
  await getDefaultController().checkUsernameAvailability(req, res);
}

export async function resolveIdentifier(
  req: Request,
  res: Response
): Promise<void> {
  await getDefaultController().resolveIdentifier(req, res);
}
