export type FirebaseAuthFailureCode =
  | 'TOKEN_EXPIRED'
  | 'SESSION_REVOKED'
  | 'INVALID_TOKEN'
  | 'AUTH_UNAVAILABLE';

export class FirebaseAuthError extends Error {
  readonly code: FirebaseAuthFailureCode;
  readonly status: number;

  constructor(
    code: FirebaseAuthFailureCode,
    status: number,
    message: string
  ) {
    super(message);
    this.name = 'FirebaseAuthError';
    this.code = code;
    this.status = status;
  }
}

function getFirebaseErrorCode(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return '';
  }

  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : '';
}

export function mapFirebaseAuthError(error: unknown): FirebaseAuthError {
  if (error instanceof FirebaseAuthError) {
    return error;
  }

  switch (getFirebaseErrorCode(error)) {
    case 'auth/id-token-expired':
      return new FirebaseAuthError(
        'TOKEN_EXPIRED',
        401,
        'Invalid or expired token'
      );
    case 'auth/id-token-revoked':
      return new FirebaseAuthError(
        'SESSION_REVOKED',
        401,
        'Session expired. Please sign in again.'
      );
    case 'auth/argument-error':
    case 'auth/invalid-id-token':
    case 'auth/invalid-credential':
    case 'auth/user-disabled':
      return new FirebaseAuthError(
        'INVALID_TOKEN',
        401,
        'Invalid or expired token'
      );
    default:
      return new FirebaseAuthError(
        'AUTH_UNAVAILABLE',
        503,
        'Authentication service temporarily unavailable'
      );
  }
}
