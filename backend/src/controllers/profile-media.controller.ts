import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { Types } from 'mongoose';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import { User } from '../models/User';
import { getR2 } from '../config/r2';

const MAX_PROFILE_IMAGE_SIZE = 5 * 1024 * 1024;
const UPLOAD_URL_SECONDS = 300;
const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

type ImageType = 'avatar' | 'cover';

function getImageType(value: unknown): ImageType | null {
  return value === 'avatar' || value === 'cover' ? value : null;
}

function getStorageFields(type: ImageType) {
  return type === 'avatar'
    ? {
        storage: 'avatarStorageKey',
        url: 'avatarUrl',
        pendingKey: 'pendingAvatarStorageKey',
        pendingMime: 'pendingAvatarMimeType',
        pendingSize: 'pendingAvatarFileSize',
        pendingExpiry: 'pendingAvatarExpiresAt',
      }
    : {
        storage: 'coverStorageKey',
        url: 'coverImageUrl',
        pendingKey: 'pendingCoverStorageKey',
        pendingMime: 'pendingCoverMimeType',
        pendingSize: 'pendingCoverFileSize',
        pendingExpiry: 'pendingCoverExpiresAt',
      };
}

function belongsToImageType(
  key: unknown,
  userId: string,
  type: ImageType
): key is string {
  return (
    typeof key === 'string' &&
    key.startsWith(`profiles/${userId}/${type}/`)
  );
}

async function deleteOwnedObject(key: unknown, userId: string, type: ImageType) {
  if (!belongsToImageType(key, userId, type)) return;

  const { client, bucket } = getR2();
  await client.send(new DeleteObjectCommand({
    Bucket: bucket,
    Key: key,
  }));
}

function getErrorStatus(error: unknown): number {
  return error instanceof Error && error.message === 'R2_NOT_CONFIGURED'
    ? 503
    : 500;
}

function getErrorMessage(error: unknown): string {
  return getErrorStatus(error) === 503
    ? 'Profile image storage is not configured.'
    : 'Unable to complete the profile image operation.';
}

export async function createProfileImageUploadUrl(
  req: Request,
  res: Response
) {
  const userId = req.user?.userId;
  if (!userId) {
    return res.status(401).json({ message: 'Authentication required.' });
  }

  const type = getImageType(req.body?.type);
  const mimeType = req.body?.mimeType;
  const fileSize = req.body?.fileSize;

  if (!type) {
    return res.status(400).json({ message: 'Choose avatar or cover image.' });
  }

  if (typeof mimeType !== 'string' || !ALLOWED_IMAGE_TYPES.has(mimeType)) {
    return res.status(400).json({
      message: 'Only JPEG, PNG and WebP images are supported.',
    });
  }

  if (
    !Number.isSafeInteger(fileSize) ||
    fileSize < 1 ||
    fileSize > MAX_PROFILE_IMAGE_SIZE
  ) {
    return res.status(400).json({
      message: 'Profile images must be 5 MB or smaller.',
    });
  }

  const fields = getStorageFields(type);
  const storageKey = `profiles/${userId}/${type}/${randomUUID()}`;

  try {
    const existingUser = await User.findById(userId)
      .select(`+${fields.pendingKey}`);

    if (!existingUser) {
      return res.status(404).json({ message: 'User not found.' });
    }

    const previousPendingKey = (existingUser as any)[fields.pendingKey];

    const { client, bucket } = getR2();

    const uploadUrl = await getSignedUrl(
      client,
      new PutObjectCommand({
        Bucket: bucket,
        Key: storageKey,
        ContentType: mimeType,
      }),
      { expiresIn: UPLOAD_URL_SECONDS }
    );

    const pendingUpdate: Record<string, unknown> = {
      [fields.pendingKey]: storageKey,
      [fields.pendingMime]: mimeType,
      [fields.pendingSize]: fileSize,
      [fields.pendingExpiry]: new Date(Date.now() + UPLOAD_URL_SECONDS * 1000),
    };

    const updatedUser = await User.findByIdAndUpdate(
      userId,
      { $set: pendingUpdate },
      { new: true }
    );

    if (!updatedUser) {
      return res.status(404).json({ message: 'User not found.' });
    }

    if (
      previousPendingKey &&
      previousPendingKey !== storageKey &&
      belongsToImageType(previousPendingKey, userId, type)
    ) {
      try {
        await deleteOwnedObject(previousPendingKey, userId, type);
      } catch (cleanupError) {
        console.error('[ProfileMedia] Previous pending upload cleanup failed:', cleanupError);
      }
    }

    return res.status(201).json({
      uploadUrl,
      method: 'PUT',
      headers: { 'Content-Type': mimeType },
      expiresIn: UPLOAD_URL_SECONDS,
      maxFileSize: MAX_PROFILE_IMAGE_SIZE,
    });
  } catch (error) {
    console.error('[ProfileMedia] Upload URL creation failed:', error);
    return res.status(getErrorStatus(error)).json({
      message: getErrorMessage(error),
    });
  }
}

export async function completeProfileImageUpload(
  req: Request,
  res: Response
) {
  const userId = req.user?.userId;
  if (!userId) {
    return res.status(401).json({ message: 'Authentication required.' });
  }

  const type = getImageType(req.body?.type);
  if (!type) {
    return res.status(400).json({ message: 'Choose avatar or cover image.' });
  }

  const fields = getStorageFields(type);

  try {
    const user = await User.findById(userId).select([
      `+${fields.storage}`,
      `+${fields.pendingKey}`,
      `+${fields.pendingMime}`,
      `+${fields.pendingSize}`,
      `+${fields.pendingExpiry}`,
    ].join(' '));

    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }

    const pendingKey = (user as any)[fields.pendingKey];
    const pendingMime = (user as any)[fields.pendingMime];
    const pendingSize = (user as any)[fields.pendingSize];
    const pendingExpiry = (user as any)[fields.pendingExpiry];

    if (!belongsToImageType(pendingKey, userId, type)) {
      return res.status(404).json({ message: 'No pending image upload found.' });
    }

    if (!(pendingExpiry instanceof Date) || pendingExpiry.getTime() <= Date.now()) {
      return res.status(410).json({ message: 'Image upload has expired.' });
    }

    const { client, bucket } = getR2();

    const uploadedObject = await client.send(new HeadObjectCommand({
      Bucket: bucket,
      Key: pendingKey,
    }));

    if (
      uploadedObject.ContentLength !== pendingSize ||
      uploadedObject.ContentType !== pendingMime ||
      !ALLOWED_IMAGE_TYPES.has(String(uploadedObject.ContentType))
    ) {
      return res.status(400).json({
        message: 'Uploaded image details do not match the requested upload.',
      });
    }

    const previousStorageKey = (user as any)[fields.storage];
    const imageUrl = `/api/users/media/${userId}/${type}?v=${Date.now()}`;

    const updatedUser = await User.findOneAndUpdate(
      {
        _id: userId,
        [fields.pendingKey]: pendingKey,
        [fields.pendingExpiry]: { $gt: new Date() },
      },
      {
        $set: {
          [fields.storage]: pendingKey,
          [fields.url]: imageUrl,
        },
        $unset: {
          [fields.pendingKey]: 1,
          [fields.pendingMime]: 1,
          [fields.pendingSize]: 1,
          [fields.pendingExpiry]: 1,
        },
      },
      { new: true }
    );

    if (!updatedUser) {
      return res.status(409).json({
        message: 'The pending upload changed or expired. Please try again.',
      });
    }

    if (
      previousStorageKey &&
      previousStorageKey !== pendingKey &&
      belongsToImageType(previousStorageKey, userId, type)
    ) {
      try {
        await deleteOwnedObject(previousStorageKey, userId, type);
      } catch (cleanupError) {
        console.error('[ProfileMedia] Previous image cleanup failed:', cleanupError);
      }
    }

    return res.status(200).json({
      message: 'Profile image updated successfully.',
      type,
      imageUrl,
    });
  } catch (error) {
    console.error('[ProfileMedia] Upload completion failed:', error);
    return res.status(getErrorStatus(error)).json({
      message: getErrorMessage(error),
    });
  }
}

export async function getProfileImage(req: Request, res: Response) {
  const rawUserId = req.params.userId;
  const rawType = req.params.type;
  const userId = Array.isArray(rawUserId) ? rawUserId[0] : rawUserId;
  const typeValue = Array.isArray(rawType) ? rawType[0] : rawType;
  const type = getImageType(typeValue);

  if (!userId || !Types.ObjectId.isValid(userId) || !type) {
    return res.status(400).json({ message: 'Invalid profile image request.' });
  }

  const fields = getStorageFields(type);

  try {
    const user = await User.findById(userId)
      .select(`+${fields.storage}`);

    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }

    const storageKey = (user as any)[fields.storage];

    if (!belongsToImageType(storageKey, userId, type)) {
      return res.status(404).json({ message: 'Profile image not found.' });
    }

    const { client, bucket } = getR2();
    const object = await client.send(new GetObjectCommand({
      Bucket: bucket,
      Key: storageKey,
    }));

    const mimeType = object.ContentType;
    const contentLength = object.ContentLength;

    if (
      !mimeType ||
      !ALLOWED_IMAGE_TYPES.has(mimeType) ||
      typeof contentLength !== 'number' ||
      contentLength < 1 ||
      contentLength > MAX_PROFILE_IMAGE_SIZE ||
      !object.Body
    ) {
      return res.status(404).json({ message: 'Profile image is unavailable.' });
    }

    const bytes = await object.Body.transformToByteArray();

    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Length', String(bytes.byteLength));
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    return res.status(200).send(Buffer.from(bytes));
  } catch (error) {
    console.error('[ProfileMedia] Image retrieval failed:', error);
    return res.status(getErrorStatus(error)).json({
      message: getErrorMessage(error),
    });
  }
}

export async function deleteOwnProfileImage(req: Request, res: Response) {
  const userId = req.user?.userId;
  if (!userId) {
    return res.status(401).json({ message: 'Authentication required.' });
  }

  const type = getImageType(req.params.type);
  if (!type) {
    return res.status(400).json({ message: 'Choose avatar or cover image.' });
  }

  const fields = getStorageFields(type);

  try {
    const user = await User.findById(userId)
      .select(`+${fields.storage}`);

    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }

    const storageKey = (user as any)[fields.storage];

    const updatedUser = await User.findOneAndUpdate(
      { _id: userId, [fields.storage]: storageKey },
      {
        $set: { [fields.url]: '' },
        $unset: { [fields.storage]: 1 },
      },
      { new: true }
    );

    if (!updatedUser) {
      return res.status(409).json({
        message: 'The profile image changed. Please try again.',
      });
    }

    if (storageKey && belongsToImageType(storageKey, userId, type)) {
      try {
        await deleteOwnedObject(storageKey, userId, type);
      } catch (cleanupError) {
        console.error('[ProfileMedia] Image deletion from storage failed:', cleanupError);
      }
    }

    return res.status(200).json({
      message: 'Profile image removed successfully.',
      type,
    });
  } catch (error) {
    console.error('[ProfileMedia] Image removal failed:', error);
    return res.status(getErrorStatus(error)).json({
      message: getErrorMessage(error),
    });
  }
}
