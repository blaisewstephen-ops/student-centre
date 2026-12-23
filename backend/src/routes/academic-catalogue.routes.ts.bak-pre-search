import { Router } from 'express';
import {
  listInstitutions,
  listProgrammeOfferings,
  listCourseUnits,
} from '../controllers/academic-catalogue.controller';
import { requireAuth } from '../middleware/auth.middleware';

const router = Router();

router.use(requireAuth);

router.get('/institutions', listInstitutions);
router.get(
  '/institutions/:institutionId/programme-offerings',
  listProgrammeOfferings
);
router.get(
  '/institutions/:institutionId/programme-offerings/:programmeOfferingId/course-units',
  listCourseUnits
);

export default router;
