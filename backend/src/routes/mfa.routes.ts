import { Router } from 'express';

import {
  carryOver,
  emailConfirm,
  emailRemove,
  emailSetup,
  getStatus,
  passkeyLoginOptions,
  passkeyLoginVerify,
  passkeyRegister,
  passkeyRegisterOptions,
  passkeyRemove,
  regenerateBackupCodes,
  sendLoginEmailCode,
  setEnabled,
  totpConfirm,
  totpRemove,
  totpSetup,
  verifyBackupCode,
  verifyEmailCode,
  verifyTotpCode,
} from '../controllers/mfa.controller';
import { requireAuth, requireFirebaseAccount } from '../middleware/auth.middleware';

const router = Router();

// Reachable with a Firebase sign-in that has NOT passed the second step yet.
router.get('/status', requireFirebaseAccount, getStatus);
router.post('/verify/totp', requireFirebaseAccount, verifyTotpCode);
router.post('/verify/backup', requireFirebaseAccount, verifyBackupCode);
router.post('/verify/email/send', requireFirebaseAccount, sendLoginEmailCode);
router.post('/verify/email', requireFirebaseAccount, verifyEmailCode);
router.post('/verify/passkey/options', requireFirebaseAccount, passkeyLoginOptions);
router.post('/verify/passkey', requireFirebaseAccount, passkeyLoginVerify);
router.post('/carry-over', requireFirebaseAccount, carryOver);

// Management: requires a fully verified session.
router.put('/enabled', requireAuth, setEnabled);
router.post('/backup-codes', requireAuth, regenerateBackupCodes);
router.post('/totp/setup', requireAuth, totpSetup);
router.post('/totp/confirm', requireAuth, totpConfirm);
router.delete('/totp', requireAuth, totpRemove);
router.post('/email/setup', requireAuth, emailSetup);
router.post('/email/confirm', requireAuth, emailConfirm);
router.delete('/email', requireAuth, emailRemove);
router.post('/passkey/register/options', requireAuth, passkeyRegisterOptions);
router.post('/passkey/register', requireAuth, passkeyRegister);
router.delete('/passkey/:id', requireAuth, passkeyRemove);

export default router;
