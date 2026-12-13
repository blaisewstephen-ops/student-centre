import { Router } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import {
  getFocusState,
  startFocus,
  stopFocus,
  getFocusDownloads,
  downloadFocusAttachment,
} from '../controllers/focus.controller';

const router = Router();

router.get('/downloads', requireAuth, getFocusDownloads);
router.get('/downloads/:messageId/file', requireAuth, downloadFocusAttachment);
router.get('/:conversationId', requireAuth, getFocusState);
router.post('/start', requireAuth, startFocus);
router.post('/:conversationId/stop', requireAuth, stopFocus);

export default router;
