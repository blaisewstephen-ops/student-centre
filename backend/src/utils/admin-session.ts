import { createHmac } from 'crypto';
import type { CookieOptions } from 'express';
import * as jwt from 'jsonwebtoken';
import { env } from '../config/env';

export const ADMIN_COOKIE = 'sc_admin';
export const ADMIN_COOKIE_PATH = '/api/admin';
const SESSION_SECONDS = 12 * 60 * 60;

export const adminCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: ADMIN_COOKIE_PATH,
  maxAge: SESSION_SECONDS * 1000,
};

// Admin sessions use their own key, derived from JWT_SECRET, so a student
// token can never be mistaken for an admin session.
function signingKey(): Buffer {
  return createHmac('sha256', env.JWT_SECRET)
    .update('student-centre-admin-session')
    .digest();
}

export function signAdminSession(adminId: string): string {
  return jwt.sign({ typ: 'admin' }, signingKey(), {
    subject: adminId,
    expiresIn: SESSION_SECONDS,
    algorithm: 'HS256',
  });
}

export function verifyAdminSession(token: string): string | null {
  try {
    const payload = jwt.verify(token, signingKey(), { algorithms: ['HS256'] });
    if (typeof payload === 'string') return null;
    if (payload.typ !== 'admin' || typeof payload.sub !== 'string') return null;
    return payload.sub;
  } catch {
    return null;
  }
}

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}
