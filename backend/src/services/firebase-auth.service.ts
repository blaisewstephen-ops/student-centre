import type { DecodedIdToken } from 'firebase-admin/auth';

import {
  FirebaseAuthError,
  mapFirebaseAuthError,
} from './firebase-auth.errors';

export {
  FirebaseAuthError,
  mapFirebaseAuthError,
} from './firebase-auth.errors';
export type { FirebaseAuthFailureCode } from './firebase-auth.errors';

export interface FirebaseTokenVerifier {
  verifyIdToken(
    token: string,
    checkRevoked?: boolean
  ): Promise<DecodedIdToken>;
}

export interface FirebaseAuthService {
  verifyIdToken(
    token: string,
    checkRevoked?: boolean
  ): Promise<DecodedIdToken>;
}

export function createFirebaseAuthService(
  verifier: FirebaseTokenVerifier
): FirebaseAuthService {
  return {
    async verifyIdToken(token, checkRevoked = true) {
      try {
        return await verifier.verifyIdToken(token, checkRevoked);
      } catch (error) {
        if (error instanceof FirebaseAuthError) {
          throw error;
        }

        throw mapFirebaseAuthError(error);
      }
    },
  };
}

let defaultService: FirebaseAuthService | null = null;

export function getFirebaseAuthService(): FirebaseAuthService {
  if (!defaultService) {
    try {
      // Lazy-loading keeps this module importable in unit tests without
      // requiring Firebase Admin environment variables.
      const { getFirebaseAdminAuth } =
        require('../config/firebase') as typeof import('../config/firebase');

      defaultService = createFirebaseAuthService(getFirebaseAdminAuth());
    } catch (error) {
      console.error('[Auth] Firebase Admin initialization failed:', error);

      throw new FirebaseAuthError(
        'AUTH_UNAVAILABLE',
        503,
        'Authentication service temporarily unavailable'
      );
    }
  }

  return defaultService;
}

// Test-only reset so suites can replace the default verifier.
export function resetFirebaseAuthServiceForTests(): void {
  defaultService = null;
}
