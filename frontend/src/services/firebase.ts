import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  getReactNativePersistence,
  initializeAuth,
  type Auth,
} from 'firebase/auth';

/**
 * Firebase client configuration.
 *
 * These values are public by design: they identify the Firebase project, not
 * the user. Keep them in EAS environment variables so every build target gets
 * the right project without committing secrets.
 */
const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.appId
);

/**
 * `EXPO_PUBLIC_AUTH_MODE` is the client-side switch that decides whether the
 * app uses Firebase or the legacy Mongo/JWT endpoints. It defaults to legacy
 * so an APK built without Firebase credentials still works.
 */
const requestedAuthMode = (process.env.EXPO_PUBLIC_AUTH_MODE || 'legacy')
  .trim()
  .toLowerCase();

export type AuthProvider = 'legacy' | 'firebase';

export const authProvider: AuthProvider =
  requestedAuthMode === 'firebase' && isFirebaseConfigured
    ? 'firebase'
    : 'legacy';

if (requestedAuthMode === 'firebase' && !isFirebaseConfigured) {
  console.warn(
    '[Firebase] EXPO_PUBLIC_AUTH_MODE=firebase but the Firebase config is incomplete; falling back to legacy auth.'
  );
}

let app: FirebaseApp | null = null;
let auth: Auth | null = null;

if (authProvider === 'firebase') {
  app = getApps().length ? getApp() : initializeApp(firebaseConfig);

  try {
    auth = initializeAuth(app, {
      persistence: getReactNativePersistence(AsyncStorage),
    });
  } catch {
    // Fast Refresh / duplicate module evaluation can initialize auth twice.
    auth = getAuth(app);
  }
}

export { app, auth };

export function getFirebaseAuth(): Auth {
  if (!auth) {
    throw new Error('Firebase authentication is not configured.');
  }
  return auth;
}
