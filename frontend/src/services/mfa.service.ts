import axios from 'axios';

import { api } from './api';
import { getFirebaseIdToken } from './firebase-auth.service';

export interface MfaStatus {
  enforced: boolean;
  enabled: boolean;
  /** True when THIS sign-in has already passed its second step. */
  verified: boolean;
  methods: { totp: boolean; passkey: boolean; email: boolean; backup: boolean };
  recoveryEmail: string | null;
  passkeys: Array<{ id: string; name: string; createdAt: string; lastUsedAt: string | null }>;
  backupCodesLeft: number;
}

export function isMfaRequired(error: unknown): boolean {
  return (
    axios.isAxiosError(error) &&
    error.response?.status === 403 &&
    (error.response?.data as { code?: string } | undefined)?.code === 'MFA_REQUIRED'
  );
}

export function mfaErrorMessage(error: unknown): string {
  const value = error as any;
  return (
    value?.response?.data?.message ||
    value?.message ||
    'Something went wrong. Please try again.'
  );
}

export function mfaErrorCode(error: unknown): string | undefined {
  return (error as any)?.response?.data?.code;
}

export async function getMfaStatus(): Promise<MfaStatus> {
  const { data } = await api.get<MfaStatus>('/mfa/status');
  return data;
}

export async function setMfaEnabled(enabled: boolean): Promise<{ enabled: boolean; backupCodes?: string[] }> {
  const { data } = await api.put('/mfa/enabled', { enabled });
  return data;
}

export async function regenerateBackupCodes(): Promise<string[]> {
  const { data } = await api.post<{ backupCodes: string[] }>('/mfa/backup-codes');
  return data.backupCodes;
}

export async function startTotpSetup(): Promise<{ secret: string; uri: string }> {
  const { data } = await api.post('/mfa/totp/setup');
  return data;
}

export async function confirmTotp(code: string): Promise<void> {
  await api.post('/mfa/totp/confirm', { code });
}

export async function removeTotp(): Promise<void> {
  await api.delete('/mfa/totp');
}

export async function startEmailSetup(email: string): Promise<{ sentTo: string }> {
  const { data } = await api.post('/mfa/email/setup', { email });
  return data;
}

export async function confirmEmail(code: string): Promise<void> {
  await api.post('/mfa/email/confirm', { code });
}

export async function removeRecoveryEmail(): Promise<void> {
  await api.delete('/mfa/email');
}

export async function getPasskeyRegisterOptions(): Promise<any> {
  const { data } = await api.post('/mfa/passkey/register/options');
  return data;
}

export async function registerPasskey(response: unknown, name?: string): Promise<void> {
  await api.post('/mfa/passkey/register', { response, name });
}

export async function removePasskey(id: string): Promise<void> {
  await api.delete('/mfa/passkey/' + encodeURIComponent(id));
}

// ----- second step while signing in ---------------------------------------

export async function verifyTotpCode(code: string): Promise<void> {
  await api.post('/mfa/verify/totp', { code });
}

export async function verifyBackupCode(code: string): Promise<void> {
  await api.post('/mfa/verify/backup', { code });
}

export async function sendLoginEmailCode(): Promise<{ sentTo: string }> {
  const { data } = await api.post('/mfa/verify/email/send');
  return data;
}

export async function verifyLoginEmailCode(code: string): Promise<void> {
  await api.post('/mfa/verify/email', { code });
}

export async function getPasskeyLoginOptions(): Promise<any> {
  const { data } = await api.post('/mfa/verify/passkey/options');
  return data;
}

export async function verifyPasskeyLogin(response: unknown): Promise<void> {
  await api.post('/mfa/verify/passkey', { response });
}

/**
 * Re-entering a password gives Firebase a new sign-in time. This runs the
 * action, then asks the server to carry the already-verified session over to
 * the new sign-in so the student is not asked for a second step again.
 */
export async function reauthenticateKeepingMfa<T>(action: () => Promise<T>): Promise<T> {
  const previousToken = await getFirebaseIdToken().catch(() => null);
  const result = await action();

  if (previousToken) {
    try {
      await api.post('/mfa/carry-over', { previousToken });
    } catch {
      // If this fails the account simply asks for the second step again.
    }
  }

  return result;
}
