import { Request, Response, NextFunction } from 'express';

import { FirebaseAuthError } from '../services/firebase-auth.errors';
import {
  createDefaultAuthDependencies,
  type AuthDependencies,
  type AuthUser,
} from '../services/auth-dependencies';
import { detectTokenKind, isLegacyTokenError } from '../utils/auth-token';

export type { AuthDependencies, AuthUser } from '../services/auth-dependencies';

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
  next: NextFunction
): Promise<void> {
  try {
    const decoded = await deps.verifyFirebaseToken(token, true);

    if (decoded.email_verified !== true) {
      respond(
        res,
        403,
        'Please verify your email before accessing this resource.',
        'EMAIL_NOT_VERIFIED'
      );
      return;
    }

    const user = await deps.findUserByFirebaseUid(decoded.uid);

    if (!user) {
      respond(res, 404, 'Profile not found', 'PROFILE_NOT_FOUND');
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

    req.user = {
      userId: user._id.toString(),
      firebaseUid: decoded.uid,
    };
    req.firebase = {
      uid: decoded.uid,
      email: decoded.email,
      emailVerified: true,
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

export function createRequireAuth(
  deps: AuthDependencies = createDefaultAuthDependencies()
) {
  return async function requireAuth(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const token = getBearerToken(req);

    if (!token) {
      respond(res, 401, 'Authentication required');
      return;
    }

    const tokenKind: 'legacy' | 'firebase' | null =
      deps.authMode === 'legacy'
        ? 'legacy'
        : deps.authMode === 'firebase'
          ? 'firebase'
          : detectTokenKind(token);

    if (!tokenKind) {
      respond(res, 401, 'Invalid or expired token');
      return;
    }

    if (tokenKind === 'legacy') {
      await authenticateLegacy(deps, token, req, res, next);
      return;
    }

    await authenticateFirebase(deps, token, req, res, next);
  };
}

let defaultRequireAuth: ReturnType<typeof createRequireAuth> | null = null;

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!defaultRequireAuth) {
    defaultRequireAuth = createRequireAuth();
  }

  await defaultRequireAuth(req, res, next);
}
