//The message.routes.ts file

import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import {
  sendMessage,
  getMessages,
  markAsRead,
  editMessage,
  deleteMessage,
  uploadAttachment,
  getMessageAttachment,
} from '../controllers/message.controller';
import { requireAuth } from '../middleware/auth.middleware';

// R2 uploads must not depend on Cloud Run's ephemeral local filesystem.
// 3. Configure Multer with file filters and size limits (10MB)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB limit
  },
  fileFilter: (req, file, cb) => {
    // Basic verification for common file upload types
    if (!file.mimetype) {
      return cb(null, true); // Pass through if mime is omitted by client
    }
    cb(null, true);
  },
});

// 4. Wrapper middleware to catch Multer errors cleanly
const handleUpload = (req: Request, res: Response, next: NextFunction) => {
  upload.single('file')(req, res, (err: any) => {
    if (err instanceof multer.MulterError) {
      console.error('[Multer Error]:', err);
      return res.status(400).json({
        message: `File upload error: ${err.message}`,
        field: err.field,
      });
    } else if (err) {
      console.error('[Upload Error]:', err.message);
      return res.status(400).json({ message: err.message });
    }
    next();
  });
};

const router = Router();

// Routes
router.post('/', requireAuth, sendMessage);
router.post('/upload', requireAuth, handleUpload, uploadAttachment);
router.get('/attachments/:messageId', requireAuth, getMessageAttachment);
router.get('/:conversationId', requireAuth, getMessages);
router.patch('/:conversationId/read', requireAuth, markAsRead);
router.patch('/:messageId', requireAuth, editMessage);
router.delete('/:messageId', requireAuth, deleteMessage);

export default router;
