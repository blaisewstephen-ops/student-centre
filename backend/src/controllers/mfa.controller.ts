import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransport,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';

import * as UserModule from '../models/User';
import { UserMfa, type IUserMfa } from '../models/UserMfa';
import { createDefaultAuthDependencies } from '../services/auth-dependencies';
import { sendMfaCodeEmail } from '../services/email.service';
import {
  buildOtpAuthUri,
  decryptSecret,
  encryptSecret,
  generateBackupCodes,
  generateEmailCode,
  generateTotpSecret,
  hashCode,
  normalizeBackupCode,
  safeEqual,
  verifyTotp,
} from '../utils/mfa-crypto';
import { mfaEnforcementOn } from '../utils/mfa-gate';

const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
const EMAIL_COOLDOWN_MS = 60 * 1000;
const EMAIL_MAX_ATTEMPTS = 5;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const REAUTH_WINDOW_SECONDS = 5 * 60;

// SHA-256 of the app signing certificate, base64url (Android passkey origin).
const DEFAULT_ANDROID_KEY_HASH = 'dPCIW-hBfLVN9CnTFmLbIwb5Rt4jRULq6KwncRYcXyI';
const DEFAULT_RP_ID = 'student-centre-api.brilliant-blaise-stephen.workers.dev';

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string
  ) {
    super(message);
  }
}

type Handler = (req: Request, res: Response) => Promise<void>;

function wrap(handler: Handler): Handler {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error instanceof HttpError) {
        res.status(error.status).json({ message: error.message, ...(error.code ? { code: error.code } : {}) });
        return;
      }
      console.error('[MFA] Unexpected error:', error instanceof Error ? error.message : error);
      res.status(500).json({ message: 'Something went wrong. Please try again.' });
    }
  };
}

function userModel(): any {
  return (UserModule as any).User ?? (UserModule as any).default ?? mongoose.models.User;
}

type AuthDeps = ReturnType<typeof createDefaultAuthDependencies>;
let cachedDeps: AuthDeps | null = null;
function authDeps(): AuthDeps {
  if (!cachedDeps) cachedDeps = createDefaultAuthDependencies();
  return cachedDeps;
}

interface Session {
  userId: string;
  uid: string;
  authTime: number;
  email: string;
}

function bearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

async function decode(token: string): Promise<{ uid: string; auth_time?: number; email?: string }> {
  const decoded = (await authDeps().verifyFirebaseToken(token, true)) as unknown as {
    uid: string;
    auth_time?: number;
    email?: string;
  };
  return decoded;
}

async function getSession(req: Request): Promise<Session> {
  const token = bearerToken(req);
  const userId = req.user?.userId;
  if (!token || !userId) throw new HttpError(401, 'Authentication required');
  const decoded = await decode(token);
  if (typeof decoded.auth_time !== 'number') throw new HttpError(401, 'Invalid or expired token');
  return { userId, uid: decoded.uid, authTime: decoded.auth_time, email: decoded.email ?? '' };
}

async function loadMfa(userId: string): Promise<IUserMfa> {
  const doc = await UserMfa.findOneAndUpdate(
    { userId },
    { $setOnInsert: { userId } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  if (!doc) throw new HttpError(500, 'Could not load security settings.');
  return doc;
}

function assertNotLocked(doc: IUserMfa): void {
  if (doc.lockedUntil && doc.lockedUntil.getTime() > Date.now()) {
    throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.', 'MFA_LOCKED');
  }
}

async function failAttempt(doc: IUserMfa, message: string): Promise<never> {
  doc.failedAttempts = (doc.failedAttempts || 0) + 1;
  if (doc.failedAttempts >= MAX_FAILS) {
    doc.failedAttempts = 0;
    doc.lockedUntil = new Date(Date.now() + LOCK_MS);
  }
  await doc.save();
  throw new HttpError(400, message, 'MFA_INVALID');
}

async function clearFailures(doc: IUserMfa): Promise<void> {
  if (doc.failedAttempts || doc.lockedUntil) {
    doc.failedAttempts = 0;
    doc.lockedUntil = undefined;
    await doc.save();
  }
}

async function markVerified(userId: string, authTime: number): Promise<void> {
  await userModel().updateOne(
    { _id: userId, mfaVerifiedAuthTimes: { $ne: authTime } },
    { $push: { mfaVerifiedAuthTimes: { $each: [authTime], $slice: -10 } } }
  );
}

function hasTotp(doc: IUserMfa): boolean {
  return Boolean(doc.totp?.secretEnc && doc.totp?.confirmedAt);
}
function hasEmail(doc: IUserMfa): boolean {
  return Boolean(doc.recoveryEmail && doc.recoveryEmailVerifiedAt);
}
function hasPasskey(doc: IUserMfa): boolean {
  return doc.passkeys.length > 0;
}
function hasFactor(doc: IUserMfa): boolean {
  return hasTotp(doc) || hasEmail(doc) || hasPasskey(doc);
}
function unusedBackupCodes(doc: IUserMfa): number {
  return doc.backupCodes.filter((c) => !c.usedAt).length;
}

function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  if (!name || !domain) return '';
  return name.slice(0, 1) + '***@' + domain;
}

async function accountState(userId: string): Promise<{ enabled: boolean; times: number[] }> {
  const user = await userModel().findById(userId).select('mfaEnabled mfaVerifiedAuthTimes').lean();
  return { enabled: user?.mfaEnabled === true, times: user?.mfaVerifiedAuthTimes ?? [] };
}

function statusPayload(enabled: boolean, verified: boolean, doc: IUserMfa) {
  return {
    enforced: mfaEnforcementOn(),
    enabled,
    verified,
    methods: {
      totp: hasTotp(doc),
      passkey: hasPasskey(doc),
      email: hasEmail(doc),
      backup: unusedBackupCodes(doc) > 0,
    },
    recoveryEmail: hasEmail(doc) ? maskEmail(doc.recoveryEmail as string) : null,
    passkeys: doc.passkeys.map((p) => ({
      id: p.credentialId,
      name: p.name,
      createdAt: p.createdAt,
      lastUsedAt: p.lastUsedAt ?? null,
    })),
    backupCodesLeft: unusedBackupCodes(doc),
  };
}

function assertCanRemove(enabled: boolean, doc: IUserMfa, removing: 'totp' | 'email' | 'passkey', passkeyId?: string): void {
  if (!enabled) return;
  const remaining =
    (removing !== 'totp' && hasTotp(doc) ? 1 : 0) +
    (removing !== 'email' && hasEmail(doc) ? 1 : 0) +
    (removing === 'passkey'
      ? doc.passkeys.filter((p) => p.credentialId !== passkeyId).length > 0
        ? 1
        : 0
      : hasPasskey(doc)
        ? 1
        : 0);
  if (remaining === 0) {
    throw new HttpError(
      400,
      'Turn off two-step verification before removing your only method.',
      'LAST_FACTOR'
    );
  }
}

// ----- status and switch ---------------------------------------------------

export const getStatus = wrap(async (req, res) => {
  const s = await getSession(req);
  const { enabled, times } = await accountState(s.userId);
  const doc = await loadMfa(s.userId);
  res.json(statusPayload(enabled, !enabled || times.includes(s.authTime), doc));
});

export const setEnabled = wrap(async (req, res) => {
  const s = await getSession(req);
  const enabled = req.body?.enabled;
  if (typeof enabled !== 'boolean') throw new HttpError(400, 'Choose on or off.');
  const doc = await loadMfa(s.userId);

  if (!enabled) {
    await userModel().updateOne({ _id: s.userId }, { $set: { mfaEnabled: false, mfaVerifiedAuthTimes: [] } });
    res.json({ enabled: false });
    return;
  }

  if (!hasFactor(doc)) {
    throw new HttpError(
      400,
      'Add an authenticator app, a passkey or a recovery email first.',
      'NO_FACTOR'
    );
  }

  let backupCodes: string[] | undefined;
  if (unusedBackupCodes(doc) === 0) {
    backupCodes = generateBackupCodes(8);
    doc.backupCodes = backupCodes.map((c) => ({ hash: hashCode(normalizeBackupCode(c), 'backup') }));
    await doc.save();
  }

  // The device turning it on stays signed in; every other sign-in must verify.
  await userModel().updateOne(
    { _id: s.userId },
    { $set: { mfaEnabled: true, mfaVerifiedAuthTimes: [s.authTime] } }
  );
  res.json({ enabled: true, ...(backupCodes ? { backupCodes } : {}) });
});

export const regenerateBackupCodes = wrap(async (req, res) => {
  const s = await getSession(req);
  const doc = await loadMfa(s.userId);
  const codes = generateBackupCodes(8);
  doc.backupCodes = codes.map((c) => ({ hash: hashCode(normalizeBackupCode(c), 'backup') }));
  await doc.save();
  res.json({ backupCodes: codes });
});

// ----- authenticator app ---------------------------------------------------

export const totpSetup = wrap(async (req, res) => {
  const s = await getSession(req);
  const doc = await loadMfa(s.userId);
  const secret = generateTotpSecret();
  doc.set('totp.pendingSecretEnc', encryptSecret(secret));
  await doc.save();
  res.json({ secret, uri: buildOtpAuthUri(secret, s.email || 'account') });
});

export const totpConfirm = wrap(async (req, res) => {
  const s = await getSession(req);
  const doc = await loadMfa(s.userId);
  assertNotLocked(doc);
  const pending = doc.totp?.pendingSecretEnc;
  if (!pending) throw new HttpError(400, 'Start the setup again.', 'NO_PENDING_SETUP');
  const counter = verifyTotp(decryptSecret(pending), String(req.body?.code ?? ''));
  if (counter === null) await failAttempt(doc, 'That code is not correct. Check the code and try again.');
  doc.set('totp.secretEnc', pending);
  doc.set('totp.confirmedAt', new Date());
  doc.set('totp.lastCounter', counter);
  doc.set('totp.pendingSecretEnc', undefined);
  doc.failedAttempts = 0;
  await doc.save();
  res.json({ ok: true });
});

export const totpRemove = wrap(async (req, res) => {
  const s = await getSession(req);
  const { enabled } = await accountState(s.userId);
  const doc = await loadMfa(s.userId);
  assertCanRemove(enabled, doc, 'totp');
  doc.set('totp', undefined);
  await doc.save();
  res.json({ ok: true });
});

// ----- recovery email ------------------------------------------------------

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function issueEmailCode(doc: IUserMfa, to: string, purpose: 'enrol' | 'login'): Promise<void> {
  if (doc.emailCodeSentAt && Date.now() - doc.emailCodeSentAt.getTime() < EMAIL_COOLDOWN_MS) {
    throw new HttpError(429, 'Please wait a minute before asking for another code.', 'MFA_COOLDOWN');
  }
  const code = generateEmailCode();
  doc.emailCodeHash = hashCode(code, 'email');
  doc.emailCodePurpose = purpose;
  doc.emailCodeExpiresAt = new Date(Date.now() + EMAIL_CODE_TTL_MS);
  doc.emailCodeSentAt = new Date();
  doc.emailCodeAttempts = 0;
  await doc.save();
  try {
    await sendMfaCodeEmail(to, code, purpose);
  } catch (error) {
    console.error('[MFA] Email send failed:', error instanceof Error ? error.message : error);
    doc.emailCodeSentAt = undefined;
    doc.emailCodeHash = undefined;
    await doc.save();
    throw new HttpError(502, 'We could not send the email right now. Please try again later.', 'EMAIL_SEND_FAILED');
  }
}

async function consumeEmailCode(doc: IUserMfa, code: unknown, purpose: 'enrol' | 'login'): Promise<void> {
  assertNotLocked(doc);
  const clean = String(code ?? '').replace(/\s/g, '');
  if (
    !doc.emailCodeHash ||
    doc.emailCodePurpose !== purpose ||
    !doc.emailCodeExpiresAt ||
    doc.emailCodeExpiresAt.getTime() < Date.now()
  ) {
    throw new HttpError(400, 'That code has expired. Ask for a new one.', 'MFA_EXPIRED');
  }
  if ((doc.emailCodeAttempts || 0) >= EMAIL_MAX_ATTEMPTS) {
    doc.emailCodeHash = undefined;
    await doc.save();
    throw new HttpError(400, 'Too many wrong codes. Ask for a new one.', 'MFA_EXPIRED');
  }
  if (!/^\d{6}$/.test(clean) || !safeEqual(hashCode(clean, 'email'), doc.emailCodeHash)) {
    doc.emailCodeAttempts = (doc.emailCodeAttempts || 0) + 1;
    await failAttempt(doc, 'That code is not correct.');
  }
  doc.emailCodeHash = undefined;
  doc.emailCodeExpiresAt = undefined;
  doc.failedAttempts = 0;
}

export const emailSetup = wrap(async (req, res) => {
  const s = await getSession(req);
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email) || email.length > 254) {
    throw new HttpError(400, 'Enter a valid email address.');
  }
  const doc = await loadMfa(s.userId);
  doc.pendingRecoveryEmail = email;
  await issueEmailCode(doc, email, 'enrol');
  res.json({ sentTo: maskEmail(email) });
});

export const emailConfirm = wrap(async (req, res) => {
  const s = await getSession(req);
  const doc = await loadMfa(s.userId);
  if (!doc.pendingRecoveryEmail) throw new HttpError(400, 'Start the setup again.', 'NO_PENDING_SETUP');
  await consumeEmailCode(doc, req.body?.code, 'enrol');
  doc.recoveryEmail = doc.pendingRecoveryEmail;
  doc.recoveryEmailVerifiedAt = new Date();
  doc.pendingRecoveryEmail = undefined;
  await doc.save();
  res.json({ ok: true, recoveryEmail: maskEmail(doc.recoveryEmail) });
});

export const emailRemove = wrap(async (req, res) => {
  const s = await getSession(req);
  const { enabled } = await accountState(s.userId);
  const doc = await loadMfa(s.userId);
  assertCanRemove(enabled, doc, 'email');
  doc.recoveryEmail = undefined;
  doc.recoveryEmailVerifiedAt = undefined;
  doc.pendingRecoveryEmail = undefined;
  await doc.save();
  res.json({ ok: true });
});

// ----- passkeys ------------------------------------------------------------

function rpId(): string {
  return process.env.PASSKEY_RP_ID || DEFAULT_RP_ID;
}

function expectedOrigins(): string[] {
  const hashes = (process.env.PASSKEY_ANDROID_HASHES || DEFAULT_ANDROID_KEY_HASH)
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean);
  return hashes.map((h) => 'android:apk-key-hash:' + h);
}

function transportsOf(p: { transports?: string[] }): AuthenticatorTransport[] | undefined {
  return p.transports && p.transports.length ? (p.transports as AuthenticatorTransport[]) : undefined;
}

function takeChallenge(doc: IUserMfa, purpose: 'register' | 'login'): string {
  const ch = doc.challenge;
  if (!ch || !ch.value || ch.purpose !== purpose || !ch.expiresAt || ch.expiresAt.getTime() < Date.now()) {
    throw new HttpError(400, 'That request expired. Please try again.', 'CHALLENGE_EXPIRED');
  }
  return ch.value;
}

export const passkeyRegisterOptions = wrap(async (req, res) => {
  const s = await getSession(req);
  const doc = await loadMfa(s.userId);
  const options = await generateRegistrationOptions({
    rpName: 'Student Centre',
    rpID: rpId(),
    userName: s.email || s.userId,
    userDisplayName: s.email || 'Student Centre account',
    userID: new TextEncoder().encode(s.userId),
    attestationType: 'none',
    excludeCredentials: doc.passkeys.map((p) => ({ id: p.credentialId, transports: transportsOf(p) })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
  });
  doc.challenge = {
    value: options.challenge,
    purpose: 'register',
    expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
  };
  await doc.save();
  res.json(options);
});

export const passkeyRegister = wrap(async (req, res) => {
  const s = await getSession(req);
  const doc = await loadMfa(s.userId);
  const expectedChallenge = takeChallenge(doc, 'register');
  const response = req.body?.response as RegistrationResponseJSON | undefined;
  if (!response || typeof response !== 'object') throw new HttpError(400, 'Missing passkey response.');

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin: expectedOrigins(),
      expectedRPID: rpId(),
      requireUserVerification: false,
    });
  } catch (error) {
    console.error('[MFA] Passkey registration failed:', error instanceof Error ? error.message : error);
    throw new HttpError(400, 'The passkey could not be verified.', 'PASSKEY_INVALID');
  }
  if (!verification.verified || !verification.registrationInfo) {
    throw new HttpError(400, 'The passkey could not be verified.', 'PASSKEY_INVALID');
  }

  const { credential } = verification.registrationInfo;
  if (doc.passkeys.some((p) => p.credentialId === credential.id)) {
    throw new HttpError(400, 'This passkey is already added.');
  }
  const rawName = String(req.body?.name ?? '').trim().slice(0, 60);
  doc.passkeys.push({
    credentialId: credential.id,
    publicKey: Buffer.from(credential.publicKey).toString('base64url'),
    counter: credential.counter,
    transports: credential.transports as string[] | undefined,
    name: rawName || 'Passkey ' + (doc.passkeys.length + 1),
    createdAt: new Date(),
  });
  doc.challenge = undefined;
  await doc.save();
  res.json({ ok: true });
});

export const passkeyRemove = wrap(async (req, res) => {
  const s = await getSession(req);
  const { enabled } = await accountState(s.userId);
  const doc = await loadMfa(s.userId);
  const id = String(req.params.id ?? '');
  if (!doc.passkeys.some((p) => p.credentialId === id)) throw new HttpError(404, 'Passkey not found.');
  assertCanRemove(enabled, doc, 'passkey', id);
  doc.passkeys = doc.passkeys.filter((p) => p.credentialId !== id);
  await doc.save();
  res.json({ ok: true });
});

// ----- completing a sign-in (second step) ---------------------------------

async function finishVerification(doc: IUserMfa, s: Session, res: Response): Promise<void> {
  await clearFailures(doc);
  await markVerified(s.userId, s.authTime);
  res.json({ verified: true });
}

export const verifyTotpCode = wrap(async (req, res) => {
  const s = await getSession(req);
  const doc = await loadMfa(s.userId);
  assertNotLocked(doc);
  if (!hasTotp(doc)) throw new HttpError(400, 'The authenticator app is not set up.', 'METHOD_UNAVAILABLE');
  const counter = verifyTotp(
    decryptSecret(doc.totp!.secretEnc as string),
    String(req.body?.code ?? ''),
    Date.now(),
    doc.totp?.lastCounter ?? null
  );
  if (counter === null) await failAttempt(doc, 'That code is not correct.');
  doc.set('totp.lastCounter', counter);
  await doc.save();
  await finishVerification(doc, s, res);
});

export const verifyBackupCode = wrap(async (req, res) => {
  const s = await getSession(req);
  const doc = await loadMfa(s.userId);
  assertNotLocked(doc);
  const hash = hashCode(normalizeBackupCode(String(req.body?.code ?? '')), 'backup');
  const entry = doc.backupCodes.find((c) => !c.usedAt && safeEqual(c.hash, hash));
  if (!entry) await failAttempt(doc, 'That backup code is not valid.');
  entry!.usedAt = new Date();
  doc.markModified('backupCodes');
  await doc.save();
  await finishVerification(doc, s, res);
});

export const sendLoginEmailCode = wrap(async (req, res) => {
  const s = await getSession(req);
  const doc = await loadMfa(s.userId);
  assertNotLocked(doc);
  if (!hasEmail(doc)) throw new HttpError(400, 'No recovery email is set up.', 'METHOD_UNAVAILABLE');
  await issueEmailCode(doc, doc.recoveryEmail as string, 'login');
  res.json({ sentTo: maskEmail(doc.recoveryEmail as string) });
});

export const verifyEmailCode = wrap(async (req, res) => {
  const s = await getSession(req);
  const doc = await loadMfa(s.userId);
  await consumeEmailCode(doc, req.body?.code, 'login');
  await doc.save();
  await finishVerification(doc, s, res);
});

export const passkeyLoginOptions = wrap(async (req, res) => {
  const s = await getSession(req);
  const doc = await loadMfa(s.userId);
  assertNotLocked(doc);
  if (!hasPasskey(doc)) throw new HttpError(400, 'No passkey is set up.', 'METHOD_UNAVAILABLE');
  const options = await generateAuthenticationOptions({
    rpID: rpId(),
    allowCredentials: doc.passkeys.map((p) => ({ id: p.credentialId, transports: transportsOf(p) })),
    userVerification: 'preferred',
  });
  doc.challenge = {
    value: options.challenge,
    purpose: 'login',
    expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
  };
  await doc.save();
  res.json(options);
});

export const passkeyLoginVerify = wrap(async (req, res) => {
  const s = await getSession(req);
  const doc = await loadMfa(s.userId);
  assertNotLocked(doc);
  const expectedChallenge = takeChallenge(doc, 'login');
  const response = req.body?.response as AuthenticationResponseJSON | undefined;
  if (!response || typeof response !== 'object') throw new HttpError(400, 'Missing passkey response.');
  const passkey = doc.passkeys.find((p) => p.credentialId === response.id);
  if (!passkey) await failAttempt(doc, 'That passkey is not registered for this account.');

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: expectedOrigins(),
      expectedRPID: rpId(),
      credential: {
        id: passkey!.credentialId,
        publicKey: new Uint8Array(Buffer.from(passkey!.publicKey, 'base64url')),
        counter: passkey!.counter,
        transports: transportsOf(passkey!),
      },
      requireUserVerification: false,
    });
  } catch (error) {
    console.error('[MFA] Passkey sign-in failed:', error instanceof Error ? error.message : error);
    await failAttempt(doc, 'The passkey could not be verified.');
    return;
  }
  if (!verification.verified) await failAttempt(doc, 'The passkey could not be verified.');

  passkey!.counter = verification.authenticationInfo.newCounter;
  passkey!.lastUsedAt = new Date();
  doc.challenge = undefined;
  doc.markModified('passkeys');
  await doc.save();
  await finishVerification(doc, s, res);
});

// ----- keeping a verified session after re-entering the password ----------

/**
 * Re-entering a password makes Firebase issue tokens with a new `auth_time`.
 * The app sends its previous (already verified) token alongside the new one;
 * if both belong to the same account and the new sign-in is fresh, the new
 * sign-in inherits the verification.
 */
export const carryOver = wrap(async (req, res) => {
  const currentToken = bearerToken(req);
  const previousToken = String(req.body?.previousToken ?? '');
  if (!currentToken || !previousToken) throw new HttpError(400, 'Missing token.');

  const current = await decode(currentToken);
  const previous = await decode(previousToken);
  if (
    current.uid !== previous.uid ||
    typeof current.auth_time !== 'number' ||
    typeof previous.auth_time !== 'number'
  ) {
    throw new HttpError(403, 'Could not confirm this session.', 'MFA_REQUIRED');
  }
  const userId = req.user?.userId;
  if (!userId) throw new HttpError(401, 'Authentication required');

  const { enabled, times } = await accountState(userId);
  if (!enabled) {
    res.json({ carried: false });
    return;
  }
  if (!times.includes(previous.auth_time)) {
    throw new HttpError(403, 'Verify with a second step first.', 'MFA_REQUIRED');
  }
  if (Date.now() / 1000 - current.auth_time > REAUTH_WINDOW_SECONDS) {
    throw new HttpError(403, 'Please enter your password again.', 'REAUTH_REQUIRED');
  }
  await markVerified(userId, current.auth_time);
  res.json({ carried: true });
});
