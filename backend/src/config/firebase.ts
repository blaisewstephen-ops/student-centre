import {
  cert,
  getApps,
  initializeApp,
  type App,
} from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';

import { env } from './env';

interface FirebaseServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

let cachedApp: App | null = null;
let cachedAuth: Auth | null = null;

function normalizePrivateKey(privateKey: string): string {
  // Environment variables commonly store newlines as literal \n sequences.
  return privateKey.replace(/\\n/g, '\n');
}

function parseServiceAccountBase64(value: string): FirebaseServiceAccount {
  let parsed: unknown;

  try {
    parsed = JSON.parse(Buffer.from(value, 'base64').toString('utf8'));
  } catch {
    throw new Error(
      'FIREBASE_SERVICE_ACCOUNT_BASE64 must contain a base64-encoded service account JSON object'
    );
  }

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    typeof (parsed as Record<string, unknown>).project_id !== 'string' ||
    typeof (parsed as Record<string, unknown>).client_email !== 'string' ||
    typeof (parsed as Record<string, unknown>).private_key !== 'string'
  ) {
    throw new Error(
      'Firebase service account JSON must include project_id, client_email, and private_key'
    );
  }

  const account = parsed as {
    project_id: string;
    client_email: string;
    private_key: string;
  };

  return {
    projectId: account.project_id,
    clientEmail: account.client_email,
    privateKey: normalizePrivateKey(account.private_key),
  };
}

function resolveServiceAccount(): FirebaseServiceAccount {
  if (env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
    return parseServiceAccountBase64(env.FIREBASE_SERVICE_ACCOUNT_BASE64);
  }

  if (
    !env.FIREBASE_PROJECT_ID ||
    !env.FIREBASE_CLIENT_EMAIL ||
    !env.FIREBASE_PRIVATE_KEY
  ) {
    throw new Error(
      'Firebase Admin SDK is not configured. Set FIREBASE_SERVICE_ACCOUNT_BASE64 or FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY.'
    );
  }

  return {
    projectId: env.FIREBASE_PROJECT_ID,
    clientEmail: env.FIREBASE_CLIENT_EMAIL,
    privateKey: normalizePrivateKey(env.FIREBASE_PRIVATE_KEY),
  };
}

export function isFirebaseConfigured(): boolean {
  return Boolean(
    env.FIREBASE_SERVICE_ACCOUNT_BASE64 ||
      (env.FIREBASE_PROJECT_ID &&
        env.FIREBASE_CLIENT_EMAIL &&
        env.FIREBASE_PRIVATE_KEY)
  );
}

export function getFirebaseAdminApp(): App {
  if (cachedApp) {
    return cachedApp;
  }

  const [existingApp] = getApps();
  if (existingApp) {
    cachedApp = existingApp;
    return cachedApp;
  }

  const serviceAccount = resolveServiceAccount();

  cachedApp = initializeApp({
    credential: cert(serviceAccount),
    projectId: serviceAccount.projectId,
  });

  return cachedApp;
}

export function getFirebaseAdminAuth(): Auth {
  if (cachedAuth) {
    return cachedAuth;
  }

  cachedAuth = getAuth(getFirebaseAdminApp());
  return cachedAuth;
}

// Test-only reset so suites do not share initialized state.
export function resetFirebaseAdminForTests(): void {
  cachedApp = null;
  cachedAuth = null;
}
