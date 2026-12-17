import { Router } from 'express';
import {
  getMyAcademicCalendar,
  saveMyAcademicCalendar,
} from '../controllers/academic-calendar.controller';
import { requireAuth } from '../middleware/auth.middleware';

const router = Router();

router.use(requireAuth);

router.get('/me', getMyAcademicCalendar);
router.put('/me', saveMyAcademicCalendar);

export default router;
