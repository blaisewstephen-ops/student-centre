//The conversation.routes.ts file

import { Router } from 'express';
import {
  createConversation,
  getMyConversations,
  getConversationById,
  deleteConversationForMe,
} from '../controllers/conversation.controller';
import { requireAuth } from '../middleware/auth.middleware';

const router = Router();

router.post('/', requireAuth, createConversation);
router.get('/', requireAuth, getMyConversations);
router.get('/:conversationId', requireAuth, getConversationById);
router.delete('/:conversationId', requireAuth, deleteConversationForMe);

export default router;