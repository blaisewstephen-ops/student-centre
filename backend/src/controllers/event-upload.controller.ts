import { Request, Response } from 'express';
import type { UploadApiResponse } from 'cloudinary';
import { cloudinary } from '../config/cloudinary';

export async function uploadEventThumbnail(
  req: Request,
  res: Response
) {
  const userId = req.user?.userId;

  if (!userId) {
    return res.status(401).json({
      message: 'Authentication required.',
    });
  }

  if (!req.file) {
    return res.status(400).json({
      message: 'Choose an event thumbnail first.',
    });
  }

  try {
    const result = await new Promise<UploadApiResponse>(
      (resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            folder: `student-centre/events/${userId}`,
            resource_type: 'image',
            allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
          },
          (error, uploaded) => {
            if (error || !uploaded) {
              reject(error || new Error('Upload returned no result.'));
              return;
            }

            resolve(uploaded);
          }
        );

        stream.end(req.file!.buffer);
      }
    );

    return res.status(201).json({
      thumbnailUrl: result.secure_url,
      thumbnailPublicId: result.public_id,
    });
  } catch (error) {
    console.error('[Events] Thumbnail upload failed:', error);

    return res.status(502).json({
      message: 'Unable to upload the event thumbnail. Please try again.',
    });
  }
}
