import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import type { DecodedIdToken } from 'firebase-admin/auth';

import type { AuthMode } from '../config/env';
import { FirebaseAuthError } from '../services/firebase-auth.errors';
import type { JwtPayload as LegacyTokenPayload } from '../utils/jwt';

export interface AuthUser {
  _id: { toString(): string };
  isVerified: boolean;
  authVersion?: number;
}

export interface AuthDependencies {
  authMode: AuthMode;
  verifyLegacyToken: (token: string) => LegacyTokenPayload;
  verifyFirebaseToken: (
    token: string,
    checkRevoked?: boolean
  ) => Promise<DecodedIdToken>;
  findUserById: (id: string) => Promise<AuthUser | null>;
  findUserByFirebaseUid: (uid: string) => Promise<AuthUser | null>;
}

type TokenKind = 'legacy' | 'firebase';

function getBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.slice(7).trim();
  return token || null;
}

function detectTokenKind(token: string): TokenKind | null {
  let payload: string | jwt.JwtPayload | null;

  try {
    payload = jwt.decode(token);
  } catch {
    return null;
  }

  if (typeof payload !== 'object' || payload === null) {
    return null;
  }

  // Check the Firebase issuer first: a custom Firebase claim named
  // `userId` must not make the token look like a legacy session.
  if (
    typeof payload.sub === 'string' &&
    typeof payload.iss === 'string' &&
    payload.iss.startsWith('https://securetoken.google.com/')
  ) {
    return 'firebase';
  }

  if (typeof payload.userId === 'string') {
    return 'legacy';
  }

  return null;
}

function isLegacyTokenError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'JsonWebTokenError' ||
      error.name === 'TokenExpiredError' ||
      error.name === 'NotBeforeError')
  );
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

function createDefaultDependencies(): AuthDependencies {
  // Lazy requires keep this module importable in unit tests without loading
  // production environment validation or the Admin SDK.
  const { env } = require('../config/env') as typeof import('../config/env');
  const { User } = require('../models/User') as typeof import('../models/User');
  const { verifyToken } =
    require('../utils/jwt') as typeof import('../utils/jwt');
  const { getFirebaseAuthService } =
    require('../services/firebase-auth.service') as typeof import('../services/firebase-auth.service');

  return {
    authMode: env.AUTH_MODE,
    verifyLegacyToken: verifyToken,
    verifyFirebaseToken: (token, checkRevoked = true) =>
      getFirebaseAuthService().verifyIdToken(token, checkRevoked),
    findUserById: (id) =>
      User.findById(id)
        .select('isVerified +authVersion')
        .lean()
        .exec() as unknown as Promise<AuthUser | null>,
    findUserByFirebaseUid: (uid) =>
      User.findOne({ firebaseUid: uid })
        .select('isVerified')
        .lean()
        .exec() as unknown as Promise<AuthUser | null>,
  };
}

export function createRequireAuth(
  deps: AuthDependencies = createDefaultDependencies()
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

    const tokenKind: TokenKind | null =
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
