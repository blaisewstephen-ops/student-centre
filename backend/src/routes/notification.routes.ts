import { Router } from 'express';
import {
  getMyNotifications,
  getAcademicCampaignNotification,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  respondToElectionInvitation,
} from '../controllers/notification.controller';
import { requireAuth } from '../middleware/auth.middleware';

const router = Router();

router.get('/', requireAuth, getMyNotifications);
router.get('/campaign/:notificationId', requireAuth, getAcademicCampaignNotification);
router.patch('/:notificationId/read', requireAuth, markNotificationRead);
router.patch('/read-all', requireAuth, markAllNotificationsRead);
router.post('/:notificationId/election-response', requireAuth, respondToElectionInvitation);
router.delete('/:notificationId', requireAuth, deleteNotification);

export default router;