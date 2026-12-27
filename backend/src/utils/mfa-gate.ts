/**
 * Second-step enforcement. A user with 2-step verification on may only use the
 * API with a Firebase sign-in (identified by the token's `auth_time`) that has
 * passed a second step. `MFA_ENFORCE=false` switches enforcement off.
 */
export interface MfaGateUser {
  mfaEnabled?: boolean | null;
  mfaVerifiedAuthTimes?: number[] | null;
}

export function mfaEnforcementOn(): boolean {
  return process.env.MFA_ENFORCE !== 'false';
}

export function mfaBlocks(
  user: MfaGateUser | null | undefined,
  decoded: { auth_time?: number } | null | undefined
): boolean {
  if (!mfaEnforcementOn()) return false;
  if (!user || user.mfaEnabled !== true) return false;
  const authTime = decoded?.auth_time;
  if (typeof authTime !== 'number') return true;
  return !(user.mfaVerifiedAuthTimes ?? []).includes(authTime);
}
