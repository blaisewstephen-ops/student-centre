import { Router } from 'express';
import {
  changeActiveUnit,
  completeAcademicProfile,
  editAcademicProfile,
  getMyAcademicProfile,
  lookupCourseShareCode,
} from '../controllers/academic-profile.controller';
import { requireAuth } from '../middleware/auth.middleware';

const router = Router();

router.use(requireAuth);
router.get('/me', getMyAcademicProfile);
router.patch('/me', editAcademicProfile);
router.post('/course-code/lookup', lookupCourseShareCode);
router.post('/complete', completeAcademicProfile);
router.patch('/active-unit', changeActiveUnit);

export default router;
