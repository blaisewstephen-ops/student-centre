import type { NextFunction, Request, Response } from 'express';
import { AdminUser } from '../models/AdminUser';
import { ADMIN_COOKIE, readCookie, verifyAdminSession } from '../utils/admin-session';

export async function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = readCookie(req.headers.cookie, ADMIN_COOKIE);
  const adminId = token ? verifyAdminSession(token) : null;
  if (!adminId) {
    res.status(401).json({ message: 'Sign in required.' });
    return;
  }

  const admin = await AdminUser.findById(adminId).select('_id name email').lean();
  if (!admin) {
    res.status(401).json({ message: 'Sign in required.' });
    return;
  }

  res.locals.admin = { id: String(admin._id), name: admin.name, email: admin.email };
  next();
}
