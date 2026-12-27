import type { DecodedIdToken } from 'firebase-admin/auth';

import type { AuthMode } from '../config/env';
import type { JwtPayload } from '../utils/jwt';

export interface AuthUser {
  _id: { toString(): string };
  isVerified: boolean;
  authVersion?: number;
}

/**
 * Injectable auth collaborators shared by HTTP and Socket.IO middleware.
 * Tests supply fakes so no Firebase credentials or database are required.
 */
export interface AuthDependencies {
  authMode: AuthMode;
  verifyLegacyToken: (token: string) => JwtPayload;
  verifyFirebaseToken: (
    token: string,
    checkRevoked?: boolean
  ) => Promise<DecodedIdToken>;
  findUserById: (id: string) => Promise<AuthUser | null>;
  findUserByFirebaseUid: (uid: string) => Promise<AuthUser | null>;
}

export function createDefaultAuthDependencies(): AuthDependencies {
  // Lazy requires keep middleware importable in unit tests without loading
  // production environment validation or the Admin SDK.
  const { env } = require('../config/env') as typeof import('../config/env');
  const { User } = require('../models/User') as typeof import('../models/User');
  const { verifyToken } =
    require('../utils/jwt') as typeof import('../utils/jwt');
  const { getFirebaseAuthService } =
    require('./firebase-auth.service') as typeof import('./firebase-auth.service');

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
        .select('isVerified mfaEnabled mfaVerifiedAuthTimes')
        .lean()
        .exec() as unknown as Promise<AuthUser | null>,
  };
}
