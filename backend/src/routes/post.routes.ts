import { createPostDocumentUploadUrl, completePostDocumentUpload, getPostDocument } from '../controllers/post.controller';
import { Router } from 'express';
import { createPost, deletePost, getPostById, getUnitPosts, updatePost } from '../controllers/post.controller';
import {
  createPostDiscussion,
  deletePostDiscussion,
  getPostDiscussions,
  updatePostDiscussion,
} from '../controllers/post-discussion.controller';
import { requireAuth } from '../middleware/auth.middleware';
import { postWriteRateLimit } from '../middleware/post-rate-limit.middleware';
import { receivePostMedia } from '../middleware/post-upload.middleware';

const router = Router();

router.use(requireAuth);
router.post('/document-upload-url', createPostDocumentUploadUrl);
router.post('/document-uploads/:uploadId/complete', completePostDocumentUpload);
router.get('/', getUnitPosts);
router.get('/:postId/document', getPostDocument);
router.get('/:postId', getPostById);
router.post('/', postWriteRateLimit, receivePostMedia, createPost);
router.patch('/:postId', postWriteRateLimit, receivePostMedia, updatePost);
router.delete('/:postId', postWriteRateLimit, deletePost);

router.get('/:postId/discussions', getPostDiscussions);
router.post('/:postId/discussions', postWriteRateLimit, createPostDiscussion);
router.patch('/:postId/discussions/:discussionId', postWriteRateLimit, updatePostDiscussion);
router.delete('/:postId/discussions/:discussionId', postWriteRateLimit, deletePostDiscussion);

export default router;
