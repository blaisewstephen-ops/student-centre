import { Request, Response, NextFunction } from 'express';
import multer from 'multer';

const allowedMediaTypes = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/quicktime',
  'video/webm',
]);

const allowedDocumentTypes = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const extension = file.originalname.split('.').pop()?.toLowerCase();

    const documentMimeByExtension: Record<string, string> = {
      pdf: 'application/pdf',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      txt: 'text/plain',
    };

    const validDocument = Boolean(
      extension &&
      (
        documentMimeByExtension[extension] === file.mimetype ||
        file.mimetype === 'application/octet-stream'
      ) &&
      (
        allowedDocumentTypes.has(file.mimetype) ||
        file.mimetype === 'application/octet-stream'
      )
    );

    const allowed = file.fieldname === 'media'
      ? allowedMediaTypes.has(file.mimetype)
      : file.fieldname === 'document'
        ? validDocument
        : false;

    if (!allowed) {
      callback(new Error('Unsupported post attachment type.'));
      return;
    }
    callback(null, true);
  },
});

export function receivePostMedia(req: Request, res: Response, next: NextFunction) {
  upload.fields([{ name: 'media', maxCount: 1 }, { name: 'document', maxCount: 1 }])(
    req,
    res,
    (error: unknown) => {
      if (!error) {
        const files = req.files as Record<string, Express.Multer.File[]> | undefined;
        if ((files?.media?.length || 0) && (files?.document?.length || 0)) {
          return res.status(400).json({ message: 'Attach either media or one document, not both.' });
        }
        return next();
      }
      if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ message: 'Attachments must be 15 MB or smaller.' });
      }
      if (error instanceof multer.MulterError) {
        return res.status(400).json({ message: 'The attached file could not be processed.' });
      }
      return res.status(400).json({
        message: 'Supported attachments are JPEG, PNG, WebP, MP4, MOV, WebM, PDF, DOCX, and TXT.',
      });
    }
  );
}
