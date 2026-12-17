import jwt from 'jsonwebtoken';

export type TokenKind = 'legacy' | 'firebase';

/**
 * Classifies a JWT without trusting it. Legacy session tokens carry a
 * `userId` claim; Firebase ID tokens are issued by the Firebase secure token
 * service. The Firebase issuer is checked first so a custom Firebase claim
 * named `userId` cannot masquerade as a legacy session.
 */
export function detectTokenKind(token: string): TokenKind | null {
  let payload: string | jwt.JwtPayload | null;

  try {
    payload = jwt.decode(token);
  } catch {
    return null;
  }

  if (typeof payload !== 'object' || payload === null) {
    return null;
  }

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

export function isLegacyTokenError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'JsonWebTokenError' ||
      error.name === 'TokenExpiredError' ||
      error.name === 'NotBeforeError')
  );
}
