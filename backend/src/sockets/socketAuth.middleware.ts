import { Socket } from 'socket.io';

import {
  createDefaultAuthDependencies,
  type AuthDependencies,
} from '../services/auth-dependencies';
import { FirebaseAuthError } from '../services/firebase-auth.errors';
import { detectTokenKind, isLegacyTokenError } from '../utils/auth-token';
import { mfaBlocks, type MfaGateUser } from '../utils/mfa-gate';

export interface AuthenticatedSocket extends Socket {
  /** Mongo `_id` as a string; every existing handler depends on this. */
  userId?: string;
  firebaseUid?: string;
}

type Next = (err?: Error) => void;

function getHandshakeToken(socket: AuthenticatedSocket): string | null {
  const token = socket.handshake?.auth?.token;
  return typeof token === 'string' && token.trim() ? token.trim() : null;
}

async function authenticateLegacy(
  deps: AuthDependencies,
  token: string,
  socket: AuthenticatedSocket,
  next: Next
): Promise<void> {
  try {
    const payload = deps.verifyLegacyToken(token);

    if (!payload.userId) {
      next(new Error('Invalid or expired token'));
      return;
    }

    const user = await deps.findUserById(payload.userId);

    if (!user) {
      next(new Error('Invalid authentication account'));
      return;
    }

    if (!user.isVerified) {
      next(new Error('EMAIL_NOT_VERIFIED'));
      return;
    }

    if ((user.authVersion ?? 0) !== payload.tokenVersion) {
      next(new Error('Invalid or expired token'));
      return;
    }

    socket.userId = payload.userId;
    next();
  } catch (error) {
    if (isLegacyTokenError(error)) {
      next(new Error('Invalid or expired token'));
      return;
    }

    console.error('[Socket Auth] Authentication error:', error);
    next(new Error('Authentication service temporarily unavailable'));
  }
}

async function authenticateFirebase(
  deps: AuthDependencies,
  token: string,
  socket: AuthenticatedSocket,
  next: Next
): Promise<void> {
  try {
    const decoded = await deps.verifyFirebaseToken(token, true);
    const user = await deps.findUserByFirebaseUid(decoded.uid);

    if (!user) {
      next(new Error('PROFILE_NOT_FOUND'));
      return;
    }

    if (decoded.email_verified !== true || !user.isVerified) {
      next(new Error('EMAIL_NOT_VERIFIED'));
      return;
    }

    if (mfaBlocks(user as unknown as MfaGateUser, decoded as unknown as { auth_time?: number })) {
      next(new Error('MFA_REQUIRED'));
      return;
    }

    socket.userId = user._id.toString();
    socket.firebaseUid = decoded.uid;
    next();
  } catch (error) {
    if (error instanceof FirebaseAuthError) {
      // Map Admin failures onto the same stable codes the REST layer uses.
      next(new Error(error.code));
      return;
    }

    console.error('[Socket Auth] Firebase authentication error:', error);
    next(new Error('Authentication service temporarily unavailable'));
  }
}

export function createSocketAuthMiddleware(
  deps: AuthDependencies = createDefaultAuthDependencies()
) {
  return async function socketAuthMiddleware(
    socket: AuthenticatedSocket,
    next: Next
  ): Promise<void> {
    const token = getHandshakeToken(socket);

    if (!token) {
      next(new Error('Authentication required'));
      return;
    }

    const tokenKind: 'legacy' | 'firebase' | null =
      deps.authMode === 'legacy'
        ? 'legacy'
        : deps.authMode === 'firebase'
          ? 'firebase'
          : detectTokenKind(token);

    if (!tokenKind) {
      next(new Error('Invalid or expired token'));
      return;
    }

    if (tokenKind === 'legacy') {
      await authenticateLegacy(deps, token, socket, next);
      return;
    }

    await authenticateFirebase(deps, token, socket, next);
  };
}

let defaultSocketAuthMiddleware: ReturnType<
  typeof createSocketAuthMiddleware
> | null = null;

export async function socketAuthMiddleware(
  socket: AuthenticatedSocket,
  next: Next
): Promise<void> {
  if (!defaultSocketAuthMiddleware) {
    defaultSocketAuthMiddleware = createSocketAuthMiddleware();
  }

  await defaultSocketAuthMiddleware(socket, next);
}
