import { Router } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import {
  completeResourceUpload,
  createResourceUploadUrl,
  createResourceThumbnailUploadUrl,
  completeResourceThumbnailUpload,
  deleteResource,
  getResourceDownloadUrl,
  listUnitResources,
  updateResource,
} from '../controllers/resource.controller';
import {
  getResourceComments,
  createResourceComment,
  updateResourceComment,
  deleteResourceComment,
} from '../controllers/resource-comment.controller';

const router = Router();

router.use(requireAuth);

router.get('/', listUnitResources);
router.post('/upload-url', createResourceUploadUrl);
router.post('/:resourceId/thumbnail-upload-url', createResourceThumbnailUploadUrl);
router.post('/:resourceId/thumbnail-complete', completeResourceThumbnailUpload);
router.post('/:resourceId/complete', completeResourceUpload);
router.get('/:resourceId/download-url', getResourceDownloadUrl);

router.get('/:resourceId/comments', getResourceComments);
router.post('/:resourceId/comments', createResourceComment);
router.patch('/:resourceId/comments/:commentId', updateResourceComment);
router.delete('/:resourceId/comments/:commentId', deleteResourceComment);
router.patch('/:resourceId', updateResource);
router.delete('/:resourceId', deleteResource);

export default router;
