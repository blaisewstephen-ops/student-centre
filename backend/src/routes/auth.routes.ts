import { Router, Request, Response } from 'express';

import { env } from '../config/env';
import {
  getMe,
  login,
  register,
  requestPasswordReset,
  requestPasswordChangeCode,
  verifyPasswordChangeCodeHandler,
  updatePasswordAuthenticated,
  verifyCurrentPasswordAuthenticated,
  resendVerification,
  resetPassword,
  verifyEmail,
} from '../controllers/auth.controller';
import {
  checkUsernameAvailability,
  registerFirebase,
  resolveIdentifier,
  syncEmailVerification,
} from '../controllers/firebase-auth.controller';
import {
  requireAuth,
  requireAuthOrFirebaseAccount,
  requireFirebaseAccount,
  requireFirebaseToken,
} from '../middleware/auth.middleware';
import {
  loginRateLimit,
  passwordResetCompleteRateLimit,
  passwordResetRequestRateLimit,
  passwordChangeCodeRequestRateLimit,
  passwordChangeCodeVerifyRateLimit,
  passwordChangeUpdateRateLimit,
  passwordChangeCurrentPasswordRateLimit,
  registerRateLimit,
  resendVerificationRateLimit,
  resolveIdentifierRateLimit,
  usernameAvailabilityRateLimit,
  verificationRateLimit,
} from '../middleware/auth-rate-limit.middleware';

const router = Router();

const useFirebaseAuth = env.AUTH_MODE !== 'legacy';
const meAuth = useFirebaseAuth ? requireAuthOrFirebaseAccount : requireAuth;

/**
 * Registration is shared by both clients during the dual-mode window:
 * a Bearer token selects the Firebase flow, otherwise the legacy
 * email/password flow is used. Firebase-only mode always requires the token.
 */
async function registerHandler(req: Request, res: Response): Promise<void> {
  const hasBearerToken =
    typeof req.headers.authorization === 'string' &&
    req.headers.authorization.startsWith('Bearer ');

  const wantsFirebase =
    env.AUTH_MODE === 'firebase' ||
    (env.AUTH_MODE === 'dual' && hasBearerToken);

  if (!wantsFirebase) {
    await register(req, res);
    return;
  }

  await requireFirebaseToken(req, res, () => {
    void registerFirebase(req, res);
  });
}

router.post('/register', registerRateLimit, registerHandler);
router.post('/login', loginRateLimit, login);
router.post('/verify-email', verificationRateLimit, verifyEmail);
router.post('/resend-verification', resendVerificationRateLimit, resendVerification);
router.post('/password-change/verify-current', requireAuth, passwordChangeCurrentPasswordRateLimit, verifyCurrentPasswordAuthenticated);
router.post('/password-change/code/request', requireAuth, passwordChangeCodeRequestRateLimit, requestPasswordChangeCode);
router.post('/password-change/code/verify', requireAuth, passwordChangeCodeVerifyRateLimit, verifyPasswordChangeCodeHandler);
router.post('/password-change/update', requireAuth, passwordChangeUpdateRateLimit, updatePasswordAuthenticated);
router.post('/password-reset/request', passwordResetRequestRateLimit, requestPasswordReset);
router.post('/password-reset/complete', passwordResetCompleteRateLimit, resetPassword);
router.get('/username-available', usernameAvailabilityRateLimit, checkUsernameAvailability);
router.get('/me', meAuth, getMe);

if (useFirebaseAuth) {
  router.post(
    '/resolve-identifier',
    resolveIdentifierRateLimit,
    resolveIdentifier
  );
  router.post('/verify-email/sync', requireFirebaseAccount, syncEmailVerification);
}

export default router;
