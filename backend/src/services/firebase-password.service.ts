import { getFirebaseAdminAuth } from '../config/firebase';
import { env } from '../config/env';

/**
 * Checks whether a proposed password is already the Firebase account's
 * current password. It never changes the active Firebase client session.
 *
 * Only an explicit invalid-password response means the passwords differ.
 * Configuration, identity, network, throttling, and unexpected API failures
 * fail closed.
 */
export async function isSameFirebasePassword(
  firebaseUid: string,
  accountEmail: string,
  candidatePassword: string
): Promise<boolean> {
  const apiKey = env.FIREBASE_WEB_API_KEY;

  if (!apiKey) {
    throw new Error('FIREBASE_WEB_API_KEY_NOT_CONFIGURED');
  }

  const normalizedEmail = accountEmail.trim().toLowerCase();
  if (!normalizedEmail || !firebaseUid || !candidatePassword) {
    throw new Error('FIREBASE_PASSWORD_CHECK_INPUT_INVALID');
  }

  const firebaseUser = await getFirebaseAdminAuth().getUser(firebaseUid);

  if (
    !firebaseUser.email ||
    firebaseUser.email.trim().toLowerCase() !== normalizedEmail ||
    !firebaseUser.emailVerified
  ) {
    throw new Error('FIREBASE_ACCOUNT_IDENTITY_MISMATCH');
  }

  let response: globalThis.Response;

  try {
    response = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: normalizedEmail,
          password: candidatePassword,
          returnSecureToken: false,
        }),
        signal: AbortSignal.timeout(8000),
      }
    );
  } catch {
    throw new Error('FIREBASE_PASSWORD_CHECK_UNAVAILABLE');
  }

  let payload: {
    error?: { message?: string };
  } = {};

  try {
    payload = await response.json() as typeof payload;
  } catch {
    throw new Error('FIREBASE_PASSWORD_CHECK_INVALID_RESPONSE');
  }

  if (response.ok) {
    // Firebase accepted the proposed password: it is already the current one.
    return true;
  }

  const firebaseError = payload.error?.message || '';

  if (
    response.status === 400 &&
    (
      firebaseError === 'INVALID_LOGIN_CREDENTIALS' ||
      firebaseError === 'INVALID_PASSWORD'
    )
  ) {
    return false;
  }

  // Never interpret throttling, disabled accounts, configuration errors,
  // or unknown Firebase responses as evidence of a different password.
  throw new Error('FIREBASE_PASSWORD_CHECK_FAILED');
}
