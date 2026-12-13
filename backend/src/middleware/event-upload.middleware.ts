import { Request, Response, NextFunction } from 'express';
import multer from 'multer';

const allowedTypes = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, callback) => {
    if (!allowedTypes.has(file.mimetype)) {
      callback(new Error('Unsupported event thumbnail format.'));
      return;
    }
    callback(null, true);
  },
});

export function receiveEventThumbnail(
  req: Request,
  res: Response,
  next: NextFunction
) {
  upload.single('thumbnail')(req, res, (error) => {
    if (!error) return next();

    if (
      error instanceof multer.MulterError &&
      error.code === 'LIMIT_FILE_SIZE'
    ) {
      return res.status(413).json({
        message: 'Event thumbnails must be 5 MB or smaller.',
      });
    }

    return res.status(400).json({
      message: 'Choose a JPEG, PNG or WebP image no larger than 5 MB.',
    });
  });
}
