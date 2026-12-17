import { Router } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import {
  createCallInvitation,
  getCallInvitation,
  acceptCallInvitation,
  declineCallInvitation,
  endCall,
  createCallAccessToken,
} from '../controllers/call.controller';

const router = Router();

router.use(requireAuth);

router.post('/', createCallInvitation);
router.get('/:callId', getCallInvitation);
router.post('/:callId/accept', acceptCallInvitation);
router.post('/:callId/decline', declineCallInvitation);
router.post('/:callId/end', endCall);
router.post('/:callId/token', createCallAccessToken);

export default router;
