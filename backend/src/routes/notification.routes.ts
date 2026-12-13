import { Router } from 'express';
import {
  getMyNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  respondToElectionInvitation,
} from '../controllers/notification.controller';
import { requireAuth } from '../middleware/auth.middleware';

const router = Router();

router.get('/', requireAuth, getMyNotifications);
router.patch('/:notificationId/read', requireAuth, markNotificationRead);
router.patch('/read-all', requireAuth, markAllNotificationsRead);
router.post('/:notificationId/election-response', requireAuth, respondToElectionInvitation);
router.delete('/:notificationId', requireAuth, deleteNotification);

export default router;