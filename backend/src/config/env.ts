
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';

const primaryEnvPath = path.resolve(__dirname, '../../.env');
const fallbackEnvPath = path.resolve(__dirname, '../../../.env');

dotenv.config({
  path: fs.existsSync(primaryEnvPath) ? primaryEnvPath : fallbackEnvPath,
});

export type AuthMode = 'legacy' | 'dual' | 'firebase';

interface EnvConfig {
  PORT: number;
  MONGO_URI: string;
  JWT_SECRET: string;
  JWT_EXPIRES_IN: string;
  CLOUDINARY_CLOUD_NAME: string;
  CLOUDINARY_API_KEY: string;
  CLOUDINARY_API_SECRET: string;
  RESEND_API_KEY: string;
  EMAIL_FROM: string;
  APP_SCHEME: string;
  NODE_ENV: string;
  AUTH_MODE: AuthMode;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
  FIREBASE_SERVICE_ACCOUNT_BASE64?: string;
  FIREBASE_WEB_API_KEY?: string;
}

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function parseAuthMode(value: string | undefined): AuthMode {
  const mode = (value || 'legacy').trim().toLowerCase();

  if (mode === 'legacy' || mode === 'dual' || mode === 'firebase') {
    return mode;
  }

  throw new Error(
    'AUTH_MODE must be one of: legacy, dual, firebase'
  );
}

export const env: EnvConfig = {
  PORT: Number(process.env.PORT) || 5000,
  MONGO_URI: requireEnv('MONGO_URI'),
  JWT_SECRET: requireEnv('JWT_SECRET'),
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  CLOUDINARY_CLOUD_NAME: requireEnv('CLOUDINARY_CLOUD_NAME'),
  CLOUDINARY_API_KEY: requireEnv('CLOUDINARY_API_KEY'),
  CLOUDINARY_API_SECRET: requireEnv('CLOUDINARY_API_SECRET'),
  RESEND_API_KEY: requireEnv('RESEND_API_KEY'),
  EMAIL_FROM: requireEnv('EMAIL_FROM'),
  APP_SCHEME: process.env.APP_SCHEME || 'studentscentre',
  NODE_ENV: process.env.NODE_ENV || 'development',
  AUTH_MODE: parseAuthMode(process.env.AUTH_MODE),
  FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID,
  FIREBASE_CLIENT_EMAIL: process.env.FIREBASE_CLIENT_EMAIL,
  FIREBASE_PRIVATE_KEY: process.env.FIREBASE_PRIVATE_KEY,
  FIREBASE_SERVICE_ACCOUNT_BASE64:
    process.env.FIREBASE_SERVICE_ACCOUNT_BASE64,
  FIREBASE_WEB_API_KEY: process.env.FIREBASE_WEB_API_KEY,
};
