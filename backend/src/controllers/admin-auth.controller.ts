import type { Request, Response } from 'express';
import { createHash, timingSafeEqual } from 'crypto';
import * as bcrypt from 'bcryptjs';
import { AdminUser } from '../models/AdminUser';
import {
  ADMIN_COOKIE,
  ADMIN_COOKIE_PATH,
  adminCookieOptions,
  signAdminSession,
} from '../utils/admin-session';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function codesMatch(provided: string, expected: string): boolean {
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function registerAdmin(req: Request, res: Response): Promise<void> {
  // Read at request time so a missing variable never affects API startup.
  const expected = process.env.ADMIN_INVITE_CODE || '';
  if (expected.length < 16) {
    res.status(503).json({ message: 'Admin sign-up is not available.' });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const name = text(body.name, 60);
  const email = text(body.email, 254).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  const inviteCode = typeof body.inviteCode === 'string' ? body.inviteCode.trim() : '';

  if (name.length < 2) {
    res.status(400).json({ message: 'Enter your name.' });
    return;
  }
  if (!EMAIL.test(email)) {
    res.status(400).json({ message: 'Enter a valid email address.' });
    return;
  }
  if (password.length < 10 || password.length > 72) {
    res.status(400).json({ message: 'Password must be 10 to 72 characters.' });
    return;
  }
  if (!codesMatch(inviteCode, expected)) {
    res.status(403).json({ message: 'Invalid invite code.' });
    return;
  }

  const taken = await AdminUser.findOne({ email }).select('_id').lean();
  if (taken) {
    res.status(409).json({ message: 'An admin with this email already exists.' });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  let admin;
  try {
    admin = await AdminUser.create({ name, email, passwordHash });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      res.status(409).json({ message: 'An admin with this email already exists.' });
      return;
    }
    throw error;
  }

  res.cookie(ADMIN_COOKIE, signAdminSession(String(admin._id)), adminCookieOptions);
  res.status(201).json({
    admin: { id: String(admin._id), name: admin.name, email: admin.email },
  });
}

export async function loginAdmin(req: Request, res: Response): Promise<void> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const email = text(body.email, 254).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';

  const admin = email ? await AdminUser.findOne({ email }).select('+passwordHash') : null;
  const ok = admin ? await bcrypt.compare(password, admin.passwordHash) : false;
  if (!admin || !ok) {
    res.status(401).json({ message: 'Incorrect email or password.' });
    return;
  }

  await AdminUser.updateOne({ _id: admin._id }, { $set: { lastLoginAt: new Date() } });
  res.cookie(ADMIN_COOKIE, signAdminSession(String(admin._id)), adminCookieOptions);
  res.json({ admin: { id: String(admin._id), name: admin.name, email: admin.email } });
}

export function logoutAdmin(_req: Request, res: Response): void {
  res.clearCookie(ADMIN_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: ADMIN_COOKIE_PATH,
  });
  res.json({ ok: true });
}

export function getMe(_req: Request, res: Response): void {
  res.json({ admin: res.locals.admin });
}
