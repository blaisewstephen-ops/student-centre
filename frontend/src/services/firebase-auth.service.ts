import {
  confirmPasswordReset,
  EmailAuthProvider,
  GoogleAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
  createUserWithEmailAndPassword,
  deleteUser,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithCredential,
  signOut,
  updateProfile,
  verifyPasswordResetCode,
  type User as FirebaseUser,
} from 'firebase/auth';
import axios from 'axios';
import { GoogleSignin } from '@react-native-google-signin/google-signin';

import { api } from './api';
import { getFirebaseAuth } from './firebase';
import { normalizeUser } from '../utils/normalize';
import type { User } from '../types/models';

const GOOGLE_WEB_CLIENT_ID =
  '883293758915-p71qe6fst9qe0cbkv4hl6b55b7rth3o2.apps.googleusercontent.com';

let googleSignInConfigured = false;

export class AuthenticationError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(message: string, code = 'AUTH_FAILED', status?: number) {
    super(message);
    this.name = 'AuthenticationError';
    this.code = code;
    this.status = status;
  }
}

/**
 * Translates Firebase error codes into user-facing copy. Raw SDK codes must
 * never reach the UI.
 */
export function mapFirebaseError(error: unknown): AuthenticationError {
  const code =
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/invalid-email':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return new AuthenticationError(
        'Incorrect email/username or password.',
        'INVALID_CREDENTIAL',
        401
      );
    case 'auth/user-disabled':
      return new AuthenticationError(
        'This account has been disabled. Please contact support.',
        'USER_DISABLED',
        403
      );
    case 'auth/email-already-in-use':
      return new AuthenticationError(
        'An account with this email already exists. Try signing in instead.',
        'EMAIL_ALREADY_IN_USE',
        409
      );
    case 'auth/account-exists-with-different-credential':
    case 'auth/credential-already-in-use':
      return new AuthenticationError(
        'An account with this email already exists using another sign-in method. Sign in with that method or contact support to link the accounts.',
        'ACCOUNT_LINK_REQUIRED',
        409
      );
    case 'auth/weak-password':
      return new AuthenticationError(
        'Use at least 8 characters with a letter and a number.',
        'WEAK_PASSWORD',
        400
      );
    case 'auth/too-many-requests':
      return new AuthenticationError(
        'Too many attempts. Please wait a few minutes and try again.',
        'TOO_MANY_REQUESTS',
        429
      );
    case 'auth/network-request-failed':
      return new AuthenticationError(
        'Check your internet connection and try again.',
        'NETWORK_ERROR'
      );
    case 'auth/requires-recent-login':
      return new AuthenticationError(
        'Please sign in again before making that change.',
        'REQUIRES_RECENT_LOGIN',
        401
      );
    case 'auth/expired-action-code':
    case 'auth/invalid-action-code':
      return new AuthenticationError(
        'That link has expired or has already been used. Request a new one.',
        'INVALID_ACTION_CODE',
        400
      );
    case 'auth/operation-not-allowed':
      return new AuthenticationError(
        'Email sign-in is not enabled for this app. Please contact support.',
        'OPERATION_NOT_ALLOWED',
        503
      );
    default:
  console.warn(
    '[Firebase Auth] Unmapped error code:',
    code || 'unknown'
  );

  return new AuthenticationError(
    `Firebase registration failed. Error code: ${code || 'unknown'}`,
    'AUTH_FAILED'
  );
  }
}

function mapBackendError(error: unknown, fallback: string): AuthenticationError {
  if (error instanceof AuthenticationError) {
    return error;
  }

  if (axios.isAxiosError(error)) {
    if (!error.response) {
      return new AuthenticationError(
        'Check your internet connection and try again.',
        'NETWORK_ERROR'
      );
    }

    const data = error.response.data as
      | { message?: string; code?: string }
      | undefined;

    return new AuthenticationError(
      data?.message || fallback,
      data?.code || 'AUTH_FAILED',
      error.response.status
    );
  }

  return new AuthenticationError(fallback, 'AUTH_FAILED');
}

export async function resolveLoginEmail(identifier: string): Promise<string> {
  const normalized = identifier.trim().toLowerCase();

  if (normalized.includes('@')) {
    return normalized;
  }

  try {
    const { data } = await api.post<{ email: string | null }>(
      '/auth/resolve-identifier',
      { identifier: normalized }
    );

    if (!data.email) {
      // Keep the same message as a failed password attempt so the endpoint
      // cannot be used to confirm which usernames exist.
      throw new AuthenticationError(
        'Incorrect email/username or password.',
        'INVALID_CREDENTIAL',
        401
      );
    }

    return data.email;
  } catch (error) {
    if (error instanceof AuthenticationError) {
      throw error;
    }

    // A legacy-only backend does not expose the resolver. Fall back to the
    // identifier as an email so email login keeps working during rollout.
    if (axios.isAxiosError(error) && error.response?.status === 404) {
      throw new AuthenticationError(
        'Username sign-in is not available yet. Sign in with your email address.',
        'RESOLVER_UNAVAILABLE',
        404
      );
    }

    throw mapBackendError(error, 'Unable to look up that account.');
  }
}

export async function signInWithFirebase(
  identifier: string,
  password: string
): Promise<{ firebaseUser: FirebaseUser; email: string }> {
  const email = await resolveLoginEmail(identifier);

  try {
    const credential = await signInWithEmailAndPassword(
      getFirebaseAuth(),
      email,
      password
    );

    return { firebaseUser: credential.user, email };
  } catch (error) {
    throw mapFirebaseError(error);
  }
}

/**
 * Signs in with Google natively, then exchanges the Google ID token for a
 * Firebase session. A cancelled Google picker returns null.
 */
export async function signInWithGoogleFirebase(): Promise<FirebaseUser | null> {
  try {
    if (!googleSignInConfigured) {
      GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID });
      googleSignInConfigured = true;
    }

    await GoogleSignin.hasPlayServices({
      showPlayServicesUpdateDialog: true,
    });

    const response = await GoogleSignin.signIn();

    if (response.type !== 'success') {
      return null;
    }

    const idToken = response.data.idToken;

    if (!idToken) {
      throw new AuthenticationError(
        'Google did not return an ID token. Check the Google sign-in configuration.',
        'GOOGLE_TOKEN_MISSING'
      );
    }

    const credential = GoogleAuthProvider.credential(idToken);
    const result = await signInWithCredential(
      getFirebaseAuth(),
      credential
    );

    return result.user;
  } catch (error) {
    if (error instanceof AuthenticationError) {
      throw error;
    }

    const code =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : '';

    if (code === 'SIGN_IN_CANCELLED') {
      return null;
    }

    if (code.startsWith('auth/')) {
      throw mapFirebaseError(error);
    }

    if (code === 'PLAY_SERVICES_NOT_AVAILABLE') {
      throw new AuthenticationError(
        'Google Play services are unavailable or need an update.',
        'GOOGLE_PLAY_SERVICES_UNAVAILABLE'
      );
    }

    if (code === 'IN_PROGRESS') {
      throw new AuthenticationError(
        'A Google sign-in is already in progress.',
        'GOOGLE_SIGN_IN_IN_PROGRESS'
      );
    }

    throw new AuthenticationError(
      'Google sign-in could not be completed. Please try again.',
      'GOOGLE_SIGN_IN_FAILED'
    );
  }
}

export async function registerWithFirebase(
  username: string,
  email: string,
  password: string,
  displayName: string
): Promise<User> {
  const auth = getFirebaseAuth();
  const normalizedEmail = email.trim().toLowerCase();

  let firebaseUser: FirebaseUser;

  try {
    const credential = await createUserWithEmailAndPassword(
      auth,
      normalizedEmail,
      password
    );
    firebaseUser = credential.user;
  } catch (error) {
    throw mapFirebaseError(error);
  }

  try {
    await updateProfile(firebaseUser, { displayName });

    const { data } = await api.post<{ user: unknown }>('/auth/register', {
      username,
      displayName,
    });

    // Email delivery is best-effort: the verification screen offers a resend
    // action, and the Mongo profile is already safely created at this point.
    try {
      await sendEmailVerification(firebaseUser);
    } catch (error) {
      console.warn('[Firebase] Verification email could not be sent:', error);
    }

    return normalizeUser(data.user);
  } catch (error) {
    // Never leave an orphaned Firebase account when profile creation fails.
    await Promise.allSettled([deleteUser(firebaseUser), signOut(auth)]);
    throw mapBackendError(error, 'Registration failed. Please try again.');
  }
}

/**
 * Completes the Student Centre profile for a Firebase user authenticated
 * through Google. Unlike email/password registration, this must not create
 * another Firebase account or sign out on a username-validation failure.
 */
export async function registerGoogleProfileWithFirebase(
  username: string,
  displayName: string
): Promise<User> {
  const firebaseUser = getFirebaseAuth().currentUser;

  if (!firebaseUser?.email) {
    throw new AuthenticationError(
      'Your Google session has expired. Please sign in again.',
      'AUTH_REQUIRED',
      401
    );
  }

  const cleanDisplayName = displayName.trim();

  if (!cleanDisplayName || cleanDisplayName.length > 50) {
    throw new AuthenticationError(
      'Display name is required and must be 50 characters or fewer.',
      'INVALID_DISPLAY_NAME',
      400
    );
  }

  try {
    await updateProfile(firebaseUser, {
      displayName: cleanDisplayName,
    });
  } catch (error) {
    throw mapFirebaseError(error);
  }

  try {
    const { data } = await api.post<{ user: unknown }>('/auth/register', {
      username,
      displayName: cleanDisplayName,
    });

    return normalizeUser(data.user);
  } catch (error) {
    throw mapBackendError(
      error,
      'Unable to complete your Google registration. Please try again.'
    );
  }
}

export async function resendVerificationEmail(): Promise<void> {
  const firebaseUser = getFirebaseAuth().currentUser;

  if (!firebaseUser) {
    throw new AuthenticationError(
      'Your session has expired. Sign in again.',
      'AUTH_REQUIRED',
      401
    );
  }

  try {
    await sendEmailVerification(firebaseUser);
  } catch (error) {
    throw mapFirebaseError(error);
  }
}

/**
 * Reloads the Firebase user, forces a fresh token with the updated
 * `email_verified` claim, and promotes the Mongo profile. Idempotent.
 */
export async function syncEmailVerification(): Promise<User> {
  const auth = getFirebaseAuth();
  const firebaseUser = auth.currentUser;

  if (!firebaseUser) {
    throw new AuthenticationError(
      'Your session has expired. Sign in again.',
      'AUTH_REQUIRED',
      401
    );
  }

  await firebaseUser.reload();

  if (!firebaseUser.emailVerified) {
    throw new AuthenticationError(
      'Your email is not verified yet. Open the link in your inbox, then try again.',
      'EMAIL_NOT_VERIFIED',
      403
    );
  }

  const token = await firebaseUser.getIdToken(true);

  try {
    const { data } = await api.post<{ user: unknown }>(
      '/auth/verify-email/sync',
      {},
      { headers: { Authorization: `Bearer ${token}` } }
    );

    return normalizeUser(data.user);
  } catch (error) {
    throw mapBackendError(error, 'Unable to confirm your verification.');
  }
}

export async function requestFirebasePasswordReset(
  email: string
): Promise<void> {
  try {
    // Firebase hosts the reset form. This avoids fragile deep links and works
    // even when the app is not installed on the device reading the email.
    await sendPasswordResetEmail(getFirebaseAuth(), email.trim().toLowerCase());
  } catch (error) {
    throw mapFirebaseError(error);
  }
}

export async function completeFirebasePasswordReset(
  oobCode: string,
  newPassword: string
): Promise<void> {
  const auth = getFirebaseAuth();

  try {
    await verifyPasswordResetCode(auth, oobCode);
    await confirmPasswordReset(auth, oobCode, newPassword);
  } catch (error) {
    throw mapFirebaseError(error);
  }
}

export async function getFirebaseIdToken(
  forceRefresh = false
): Promise<string | null> {
  const firebaseUser = getFirebaseAuth().currentUser;
  return firebaseUser ? firebaseUser.getIdToken(forceRefresh) : null;
}

export async function logoutFirebase(): Promise<void> {
  await signOut(getFirebaseAuth());
}


/**
 * Reauthenticates the currently signed-in Firebase user.
 * The current password is sent only to Firebase, never to our backend.
 */
export async function reauthenticateFirebasePassword(
  currentPassword: string
): Promise<void> {
  const firebaseUser = getFirebaseAuth().currentUser;

  if (!firebaseUser?.email) {
    throw new AuthenticationError(
      'Your session has expired. Please sign in again.',
      'AUTH_REQUIRED',
      401
    );
  }

  try {
    const credential = EmailAuthProvider.credential(
      firebaseUser.email,
      currentPassword
    );

    await reauthenticateWithCredential(firebaseUser, credential);
  } catch (error) {
    const mapped = mapFirebaseError(error);

    if (
      mapped.code === 'INVALID_CREDENTIAL' ||
      mapped.code === 'AUTH_FAILED'
    ) {
      throw new AuthenticationError(
        'The current password is incorrect.',
        'INCORRECT_CURRENT_PASSWORD',
        401
      );
    }

    throw mapped;
  }
}

export async function updateReauthenticatedFirebasePassword(
  newPassword: string
): Promise<void> {
  const firebaseUser = getFirebaseAuth().currentUser;

  if (!firebaseUser) {
    throw new AuthenticationError(
      'Your session has expired. Please sign in again.',
      'AUTH_REQUIRED',
      401
    );
  }

  try {
    await updatePassword(firebaseUser, newPassword);
  } catch (error) {
    throw mapFirebaseError(error);
  }
}

/** True when the signed-in account has a password (not Google-only). */
export function hasPasswordProvider(): boolean {
  const current = getFirebaseAuth().currentUser;
  return Boolean(current?.providerData.some((p) => p.providerId === 'password'));
}

/** Confirms a Google-only account by asking it to sign in with Google again. */
export async function reauthenticateWithGoogle(): Promise<void> {
  const firebaseUser = getFirebaseAuth().currentUser;

  if (!firebaseUser) {
    throw new AuthenticationError(
      'Your session has expired. Please sign in again.',
      'AUTH_REQUIRED',
      401
    );
  }

  try {
    if (!googleSignInConfigured) {
      GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID });
      googleSignInConfigured = true;
    }

    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const response = await GoogleSignin.signIn();

    if (response.type !== 'success' || !response.data.idToken) {
      throw new AuthenticationError('Google sign-in was cancelled.', 'GOOGLE_SIGN_IN_CANCELLED');
    }

    await reauthenticateWithCredential(
      firebaseUser,
      GoogleAuthProvider.credential(response.data.idToken)
    );
  } catch (error) {
    if (error instanceof AuthenticationError) {
      throw error;
    }

    throw mapFirebaseError(error);
  }
}
