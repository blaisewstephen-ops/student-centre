import { mfaBlocks, type MfaGateUser } from '../utils/mfa-gate';
import { Request, Response, NextFunction } from 'express';

import { FirebaseAuthError } from '../services/firebase-auth.errors';
import {
  createDefaultAuthDependencies,
  type AuthDependencies,
  type AuthUser,
} from '../services/auth-dependencies';
import { detectTokenKind, isLegacyTokenError } from '../utils/auth-token';

export type { AuthDependencies, AuthUser } from '../services/auth-dependencies';

type TokenKind = 'legacy' | 'firebase';

interface FirebaseAuthOptions {
  enforceMfa?: boolean;
  /** Load the Mongo user mapped to the Firebase UID. */
  loadAccount: boolean;
  /** Reject tokens whose email is unverified or whose Mongo profile is unverified. */
  requireVerified: boolean;
}

interface RequestHandler {
  (req: Request, res: Response, next: NextFunction): Promise<void>;
}

function getBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.slice(7).trim();
  return token || null;
}

function respond(
  res: Response,
  status: number,
  message: string,
  code?: string
): void {
  const payload: { message: string; code?: string } = { message };

  if (code) {
    payload.code = code;
  }

  res.status(status);
  res.json(payload);
}

function resolveTokenKind(
  authMode: AuthDependencies['authMode'],
  token: string
): TokenKind | null {
  if (authMode === 'legacy') {
    return 'legacy';
  }

  if (authMode === 'firebase') {
    return 'firebase';
  }

  return detectTokenKind(token);
}

async function authenticateLegacy(
  deps: AuthDependencies,
  token: string,
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const payload = deps.verifyLegacyToken(token);

    if (!payload.userId) {
      respond(res, 401, 'Invalid or expired token');
      return;
    }

    const user = await deps.findUserById(payload.userId);

    if (!user) {
      respond(res, 401, 'Invalid authentication account');
      return;
    }

    if (!user.isVerified) {
      respond(
        res,
        403,
        'Please verify your email before accessing this resource.',
        'EMAIL_NOT_VERIFIED'
      );
      return;
    }

    if ((user.authVersion ?? 0) !== payload.tokenVersion) {
      respond(res, 401, 'Session expired. Please sign in again.');
      return;
    }

    req.user = { userId: payload.userId };
    next();
  } catch (error) {
    if (isLegacyTokenError(error)) {
      respond(res, 401, 'Invalid or expired token');
      return;
    }

    console.error('[Auth] Authentication middleware error:', error);
    respond(res, 500, 'Authentication service temporarily unavailable');
  }
}

async function authenticateFirebase(
  deps: AuthDependencies,
  token: string,
  req: Request,
  res: Response,
  next: NextFunction,
  options: FirebaseAuthOptions
): Promise<void> {
  try {
    const decoded = await deps.verifyFirebaseToken(token, true);
    const emailVerified = decoded.email_verified === true;

    req.firebase = {
      uid: decoded.uid,
      email: decoded.email,
      emailVerified,
    };

    if (options.requireVerified && !emailVerified) {
      respond(
        res,
        403,
        'Please verify your email before accessing this resource.',
        'EMAIL_NOT_VERIFIED'
      );
      return;
    }

    if (!options.loadAccount) {
      next();
      return;
    }

    const user = await deps.findUserByFirebaseUid(decoded.uid);

    if (!user) {
      respond(res, 404, 'Profile not found', 'PROFILE_NOT_FOUND');
      return;
    }

    if (options.requireVerified && !user.isVerified) {
      respond(
        res,
        403,
        'Please verify your email before accessing this resource.',
        'EMAIL_NOT_VERIFIED'
      );
      return;
    }

    if (
      options.enforceMfa &&
      mfaBlocks(user as unknown as MfaGateUser, decoded as unknown as { auth_time?: number })
    ) {
      respond(res, 403, 'Two-step verification is required.', 'MFA_REQUIRED');
      return;
    }

    req.user = {
      userId: user._id.toString(),
      firebaseUid: decoded.uid,
    };

    next();
  } catch (error) {
    if (error instanceof FirebaseAuthError) {
      respond(res, error.status, error.message, error.code);
      return;
    }

    console.error('[Auth] Firebase authentication error:', error);
    respond(res, 500, 'Authentication service temporarily unavailable');
  }
}

/**
 * Verifies a Firebase ID token and exposes `req.firebase` without requiring a
 * Mongo profile. Used for registration and profile completion, where a
 * Firebase account legitimately exists before the Mongo user does.
 */
export function createRequireFirebaseToken(
  deps: AuthDependencies = createDefaultAuthDependencies()
): RequestHandler {
  return async function requireFirebaseToken(req, res, next) {
    const token = getBearerToken(req);

    if (!token) {
      respond(res, 401, 'Authentication required');
      return;
    }

    await authenticateFirebase(deps, token, req, res, next, {
      loadAccount: false,
      requireVerified: false,
    });
  };
}

/**
 * Verifies a Firebase ID token and loads the mapped Mongo user without
 * requiring verification. Used by `/auth/me` and email-verification sync so
 * the app can render its verification gate.
 */
export function createRequireFirebaseAccount(
  deps: AuthDependencies = createDefaultAuthDependencies()
): RequestHandler {
  return async function requireFirebaseAccount(req, res, next) {
    const token = getBearerToken(req);

    if (!token) {
      respond(res, 401, 'Authentication required');
      return;
    }

    await authenticateFirebase(deps, token, req, res, next, {
      loadAccount: true,
      requireVerified: false,
    });
  };
}

/**
 * Strict authentication: legacy JWTs must be verified accounts; Firebase
 * tokens must have a verified email and a verified Mongo profile.
 */
export function createRequireAuth(
  deps: AuthDependencies = createDefaultAuthDependencies()
): RequestHandler {
  return async function requireAuth(req, res, next) {
    const token = getBearerToken(req);

    if (!token) {
      respond(res, 401, 'Authentication required');
      return;
    }

    const tokenKind = resolveTokenKind(deps.authMode, token);

    if (!tokenKind) {
      respond(res, 401, 'Invalid or expired token');
      return;
    }

    if (tokenKind === 'legacy') {
      await authenticateLegacy(deps, token, req, res, next);
      return;
    }

    await authenticateFirebase(deps, token, req, res, next, {
      loadAccount: true,
      requireVerified: true,
      enforceMfa: true,
    });
  };
}

/**
 * Drops the Firebase verification gate but keeps legacy sessions strict.
 * `/auth/me` uses this so unverified Firebase users can be routed to the
 * verification screen without weakening legacy access.
 */
export function createRequireAuthOrFirebaseAccount(
  deps: AuthDependencies = createDefaultAuthDependencies()
): RequestHandler {
  return async function requireAuthOrFirebaseAccount(req, res, next) {
    const token = getBearerToken(req);

    if (!token) {
      respond(res, 401, 'Authentication required');
      return;
    }

    const tokenKind = resolveTokenKind(deps.authMode, token);

    if (!tokenKind) {
      respond(res, 401, 'Invalid or expired token');
      return;
    }

    if (tokenKind === 'legacy') {
      await authenticateLegacy(deps, token, req, res, next);
      return;
    }

    await authenticateFirebase(deps, token, req, res, next, {
      loadAccount: true,
      requireVerified: false,
      enforceMfa: true,
    });
  };
}

function lazily<T>(factory: () => T): () => T {
  let instance: T | null = null;

  return () => {
    if (!instance) {
      instance = factory();
    }

    return instance;
  };
}

const getDefaultRequireAuth = lazily(() => createRequireAuth());
const getDefaultRequireFirebaseToken = lazily(() => createRequireFirebaseToken());
const getDefaultRequireFirebaseAccount = lazily(() => createRequireFirebaseAccount());
const getDefaultRequireAuthOrFirebaseAccount = lazily(() =>
  createRequireAuthOrFirebaseAccount()
);

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  await getDefaultRequireAuth()(req, res, next);
}

export async function requireFirebaseToken(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  await getDefaultRequireFirebaseToken()(req, res, next);
}

export async function requireFirebaseAccount(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  await getDefaultRequireFirebaseAccount()(req, res, next);
}

export async function requireAuthOrFirebaseAccount(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  await getDefaultRequireAuthOrFirebaseAccount()(req, res, next);
}
