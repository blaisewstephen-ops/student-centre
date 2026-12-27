import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireAdmin } from '../middleware/admin-auth.middleware';
import {
  getMe,
  loginAdmin,
  logoutAdmin,
  registerAdmin,
} from '../controllers/admin-auth.controller';
import {
  completeUpload,
  createUploadUrl,
  deleteRelease,
  listReleases,
  publishRelease,
  updateRelease,
  withdrawRelease,
} from '../controllers/admin-release.controller';

const router = Router();

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many attempts. Try again later.' },
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many attempts. Try again later.' },
});

router.post('/auth/register', registerLimiter, registerAdmin);
router.post('/auth/login', loginLimiter, loginAdmin);
router.post('/auth/logout', logoutAdmin);
router.get('/auth/me', requireAdmin, getMe);

router.get('/releases', requireAdmin, listReleases);
router.post('/releases/upload-url', requireAdmin, createUploadUrl);
router.post('/releases/:id/complete', requireAdmin, completeUpload);
router.post('/releases/:id/publish', requireAdmin, publishRelease);
router.post('/releases/:id/withdraw', requireAdmin, withdrawRelease);
router.patch('/releases/:id', requireAdmin, updateRelease);
router.delete('/releases/:id', requireAdmin, deleteRelease);

export default router;
