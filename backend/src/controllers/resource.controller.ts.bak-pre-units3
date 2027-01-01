import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { randomUUID } from 'crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import { AcademicProfile } from '../models/AcademicProfile';
import { Resource } from '../models/Resource';
import { getR2 } from '../config/r2';
import { matchOwnedCourseUnit, normalizeCourseUnitKey } from '../utils/posts';

const MAX_FILE_SIZE = 50 * 1024 * 1024;
const MAX_THUMBNAIL_SIZE = 5 * 1024 * 1024;
const ALLOWED_THUMBNAIL_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);
const UPLOAD_URL_SECONDS = 300;
const DOWNLOAD_URL_SECONDS = 21600;
const COMPLETION_WINDOW_MS = 10 * 60 * 1000;
const PAGE_SIZE = 50;

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'text/csv',
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/quicktime',
  'video/webm',
]);

function getErrorStatus(error: unknown): number {
  return error instanceof Error && error.message === 'R2_NOT_CONFIGURED'
    ? 503
    : 500;
}

function getErrorMessage(error: unknown): string {
  return getErrorStatus(error) === 503
    ? 'Library storage is not configured yet.'
    : 'Unable to complete the resource operation.';
}

function cleanFileName(value: string): string {
  return value
    .replace(/[\\/]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 180);
}

function getProfileUnits(profile: {
  mainUnits: string[];
  commonUnits: string[];
  otherUnits: string[];
}): string[] {
  return [
    ...profile.mainUnits,
    ...profile.commonUnits,
    ...(profile.otherUnits || []),
  ];
}

async function getMembership(userId: string, requestedUnit: string) {
  const profile = await AcademicProfile.findOne({ user: userId })
    .select('institution mainUnits commonUnits otherUnits');

  if (!profile || !profile.institution?.trim()) return null;

  const courseUnit = matchOwnedCourseUnit(
    getProfileUnits(profile),
    requestedUnit
  );

  if (!courseUnit) return null;

  return {
    institution: profile.institution.trim(),
    institutionKey: profile.institution.trim().toLocaleLowerCase(),
    courseUnit,
    courseUnitKey: normalizeCourseUnitKey(courseUnit),
  };
}

function getResourceId(req: Request): string {
  const value = req.params.resourceId;
  return Array.isArray(value) ? value[0] || '' : value || '';
}

function toResourceDto(resource: any) {
  const uploader = resource.uploadedBy &&
    typeof resource.uploadedBy === 'object'
    ? resource.uploadedBy
    : null;

  return {
    id: resource._id.toString(),
    institution: resource.institution,
    courseUnit: resource.courseUnit,
    title: resource.title,
    description: resource.description,
    fileName: resource.fileName,
    mimeType: resource.mimeType,
    fileSize: resource.fileSize,
    thumbnailUrl: resource.thumbnailUrl || '',
    uploadedBy: {
      id: uploader?._id?.toString() || resource.uploadedBy?.toString() || '',
      displayName: uploader?.displayName || 'Student',
      username: uploader?.username || '',
      avatarUrl: uploader?.avatarUrl || '',
    },
    createdAt: resource.createdAt,
    updatedAt: resource.updatedAt,
  };
}

export async function createResourceUploadUrl(req: Request, res: Response) {
  const userId = req.user?.userId;
  if (!userId) return res.status(401).json({ message: 'Authentication required.' });

  const body = req.body || {};
  const courseUnit = typeof body.courseUnit === 'string' ? body.courseUnit.trim() : '';
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const fileName = typeof body.fileName === 'string' ? cleanFileName(body.fileName) : '';
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
  const fileSize = Number(body.fileSize);

  if (!courseUnit || courseUnit.length > 60) {
    return res.status(400).json({ message: 'Choose a valid course unit.' });
  }
  if (!title || title.length > 120) {
    return res.status(400).json({ message: 'Enter a title of up to 120 characters.' });
  }
  if (description.length > 500) {
    return res.status(400).json({ message: 'Description must be 500 characters or fewer.' });
  }
  if (!fileName || fileName.length > 180 || fileName === '.' || fileName === '..') {
    return res.status(400).json({ message: 'Choose a valid file name.' });
  }
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    return res.status(400).json({ message: 'This file type is not supported.' });
  }
  if (!Number.isSafeInteger(fileSize) || fileSize < 1 || fileSize > MAX_FILE_SIZE) {
    return res.status(400).json({ message: 'Files must be between 1 byte and 50 MB.' });
  }

  try {
    const membership = await getMembership(userId, courseUnit);
    if (!membership) {
      return res.status(403).json({ message: 'You do not belong to this course unit.' });
    }

    const { client, bucket } = getR2();
    const storageKey = `library/${randomUUID()}`;
    const uploadExpiresAt = new Date(Date.now() + COMPLETION_WINDOW_MS);

    const resource = await Resource.create({
      ...membership,
      title,
      description,
      fileName,
      mimeType,
      fileSize,
      storageKey,
      uploadedBy: new Types.ObjectId(userId),
      status: 'pending',
      uploadExpiresAt,
    });

    try {
      const uploadUrl = await getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket: bucket,
          Key: storageKey,
          ContentType: mimeType,
        }),
        { expiresIn: UPLOAD_URL_SECONDS }
      );

      return res.status(201).json({
        resourceId: resource._id.toString(),
        uploadUrl,
        method: 'PUT',
        headers: { 'Content-Type': mimeType },
        expiresIn: UPLOAD_URL_SECONDS,
        maxFileSize: MAX_FILE_SIZE,
      });
    } catch (error) {
      await Resource.deleteOne({ _id: resource._id, uploadedBy: userId });
      throw error;
    }
  } catch (error) {
    console.error('[Resources] Upload URL creation failed:', error);
    return res.status(getErrorStatus(error)).json({
      message: getErrorMessage(error),
    });
  }
}

export async function createResourceThumbnailUploadUrl(req: Request, res: Response) {
  const userId = req.user?.userId;
  if (!userId) return res.status(401).json({ message: 'Authentication required.' });

  const resourceId = getResourceId(req);
  if (!Types.ObjectId.isValid(resourceId)) {
    return res.status(400).json({ message: 'Invalid resource ID.' });
  }

  const body = req.body || {};
  const mimeType = typeof body.mimeType === 'string'
    ? body.mimeType.trim().toLowerCase()
    : '';
  const fileSize = Number(body.fileSize);

  if (!ALLOWED_THUMBNAIL_MIME_TYPES.has(mimeType)) {
    return res.status(400).json({ message: 'Thumbnail must be a JPEG, PNG, or WebP image.' });
  }
  if (!Number.isSafeInteger(fileSize) || fileSize < 1 || fileSize > MAX_THUMBNAIL_SIZE) {
    return res.status(400).json({ message: 'Thumbnail must be between 1 byte and 5 MB.' });
  }

  try {
    const resource = await Resource.findOne({
      _id: resourceId,
      uploadedBy: userId,
      status: 'pending',
    });

    if (!resource) {
      return res.status(404).json({ message: 'Pending resource upload not found.' });
    }

    if (!resource.uploadExpiresAt || resource.uploadExpiresAt.getTime() < Date.now()) {
      return res.status(410).json({ message: 'Upload completion window expired.' });
    }

    const { client, bucket } = getR2();
    const thumbnailStorageKey = `library-thumbnails/${randomUUID()}`;
    const uploadUrl = await getSignedUrl(
      client,
      new PutObjectCommand({
        Bucket: bucket,
        Key: thumbnailStorageKey,
        ContentType: mimeType,
      }),
      { expiresIn: UPLOAD_URL_SECONDS }
    );

    resource.thumbnailStorageKey = thumbnailStorageKey;
    resource.thumbnailMimeType = mimeType;
    resource.thumbnailFileSize = fileSize;
    await resource.save();

    return res.status(201).json({
      uploadUrl,
      method: 'PUT',
      headers: { 'Content-Type': mimeType },
      expiresIn: UPLOAD_URL_SECONDS,
      maxFileSize: MAX_THUMBNAIL_SIZE,
    });
  } catch (error) {
    console.error('[Resources] Thumbnail upload URL creation failed:', error);
    return res.status(getErrorStatus(error)).json({
      message: getErrorMessage(error),
    });
  }
}

export async function completeResourceThumbnailUpload(req: Request, res: Response) {
  const userId = req.user?.userId;
  if (!userId) return res.status(401).json({ message: 'Authentication required.' });

  const resourceId = getResourceId(req);
  if (!Types.ObjectId.isValid(resourceId)) {
    return res.status(400).json({ message: 'Invalid resource ID.' });
  }

  try {
    const resource = await Resource.findOne({
      _id: resourceId,
      uploadedBy: userId,
      status: 'pending',
    });

    if (!resource || !resource.thumbnailStorageKey) {
      return res.status(404).json({ message: 'Pending thumbnail upload not found.' });
    }

    if (!resource.uploadExpiresAt || resource.uploadExpiresAt.getTime() < Date.now()) {
      return res.status(410).json({ message: 'Upload completion window expired.' });
    }

    const { client, bucket } = getR2();
    const object = await client.send(new HeadObjectCommand({
      Bucket: bucket,
      Key: resource.thumbnailStorageKey,
    }));

    if (
      object.ContentLength !== resource.thumbnailFileSize ||
      object.ContentType !== resource.thumbnailMimeType ||
      !ALLOWED_THUMBNAIL_MIME_TYPES.has(object.ContentType || '')
    ) {
      return res.status(400).json({
        message: 'Uploaded thumbnail details do not match the requested upload.',
      });
    }

    return res.status(200).json({ message: 'Thumbnail uploaded successfully.' });
  } catch (error) {
    console.error('[Resources] Thumbnail upload completion failed:', error);
    return res.status(getErrorStatus(error)).json({
      message: getErrorMessage(error),
    });
  }
}

export async function completeResourceUpload(req: Request, res: Response) {
  const userId = req.user?.userId;
  if (!userId) return res.status(401).json({ message: 'Authentication required.' });

  const resourceId = getResourceId(req);
  if (!Types.ObjectId.isValid(resourceId)) {
    return res.status(400).json({ message: 'Invalid resource ID.' });
  }

  try {
    const resource = await Resource.findOne({
      _id: resourceId,
      uploadedBy: userId,
      status: 'pending',
    });

    if (!resource) {
      return res.status(404).json({ message: 'Pending upload not found.' });
    }

    if (!resource.uploadExpiresAt || resource.uploadExpiresAt.getTime() < Date.now()) {
      return res.status(410).json({ message: 'Upload completion window expired.' });
    }

    const { client, bucket } = getR2();

    if (resource.thumbnailStorageKey) {
      const thumbnailObject = await client.send(new HeadObjectCommand({
        Bucket: bucket,
        Key: resource.thumbnailStorageKey,
      }));

      if (
        thumbnailObject.ContentLength !== resource.thumbnailFileSize ||
        thumbnailObject.ContentType !== resource.thumbnailMimeType ||
        !ALLOWED_THUMBNAIL_MIME_TYPES.has(thumbnailObject.ContentType || '')
      ) {
        return res.status(400).json({
          message: 'Upload the selected thumbnail successfully before completing this resource.',
        });
      }
    }

    const object = await client.send(new HeadObjectCommand({
      Bucket: bucket,
      Key: resource.storageKey,
    }));

    if (
      object.ContentLength !== resource.fileSize ||
      object.ContentType !== resource.mimeType
    ) {
      return res.status(400).json({
        message: 'Uploaded file details do not match the requested upload.',
      });
    }

    resource.status = 'ready';
    resource.uploadExpiresAt = undefined;
    await resource.save();

    return res.status(200).json({
      message: 'Resource uploaded successfully.',
      resource: toResourceDto(resource),
    });
  } catch (error) {
    console.error('[Resources] Upload completion failed:', error);
    return res.status(getErrorStatus(error)).json({
      message: getErrorMessage(error),
    });
  }
}

export async function listUnitResources(req: Request, res: Response) {
  const userId = req.user?.userId;
  if (!userId) return res.status(401).json({ message: 'Authentication required.' });

  const courseUnit = typeof req.query.courseUnit === 'string'
    ? req.query.courseUnit.trim()
    : '';

  if (!courseUnit || courseUnit.length > 60) {
    return res.status(400).json({ message: 'Choose a valid course unit.' });
  }

  try {
    const membership = await getMembership(userId, courseUnit);
    if (!membership) {
      return res.status(403).json({ message: 'You do not belong to this course unit.' });
    }

    const resources = await Resource.find({
      institutionKey: membership.institutionKey,
      courseUnitKey: membership.courseUnitKey,
      status: 'ready',
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(PAGE_SIZE)
      .populate('uploadedBy', 'displayName username avatarUrl')
      .lean();

    let thumbnailR2: ReturnType<typeof getR2> | null = null;
    if (resources.some((resource: any) => Boolean(resource.thumbnailStorageKey))) {
      try {
        thumbnailR2 = getR2();
      } catch (error) {
        console.error('[Resources] Thumbnail storage is unavailable:', error);
      }
    }

    const resourceDtos = await Promise.all(resources.map(async (resource: any) => {
      let thumbnailUrl = '';

      if (resource.thumbnailStorageKey && thumbnailR2) {
        try {
          thumbnailUrl = await getSignedUrl(
            thumbnailR2.client,
            new GetObjectCommand({
              Bucket: thumbnailR2.bucket,
              Key: resource.thumbnailStorageKey,
            }),
            { expiresIn: DOWNLOAD_URL_SECONDS }
          );
        } catch (error) {
          console.error('[Resources] Thumbnail preview URL creation failed:', error);
        }
      }

      return toResourceDto({ ...resource, thumbnailUrl });
    }));

    return res.status(200).json({
      resources: resourceDtos,
    });
  } catch (error) {
    console.error('[Resources] Listing failed:', error);
    return res.status(500).json({ message: 'Unable to load course resources.' });
  }
}

export async function getResourceDownloadUrl(req: Request, res: Response) {
  const userId = req.user?.userId;
  if (!userId) return res.status(401).json({ message: 'Authentication required.' });

  const resourceId = getResourceId(req);
  if (!Types.ObjectId.isValid(resourceId)) {
    return res.status(400).json({ message: 'Invalid resource ID.' });
  }

  try {
    const resource = await Resource.findOne({
      _id: resourceId,
      status: 'ready',
    });

    if (!resource) {
      return res.status(404).json({ message: 'Resource not found.' });
    }

    const membership = await getMembership(userId, resource.courseUnit);
    if (
      !membership ||
      membership.institutionKey !== resource.institutionKey ||
      membership.courseUnitKey !== resource.courseUnitKey
    ) {
      return res.status(403).json({ message: 'You cannot access this resource.' });
    }

    const { client, bucket } = getR2();
    const downloadUrl = await getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: resource.storageKey,
      }),
      { expiresIn: DOWNLOAD_URL_SECONDS }
    );

    return res.status(200).json({
      downloadUrl,
      expiresIn: DOWNLOAD_URL_SECONDS,
    });
  } catch (error) {
    console.error('[Resources] Download URL creation failed:', error);
    return res.status(getErrorStatus(error)).json({
      message: getErrorMessage(error),
    });
  }
}

export async function updateResource(req: Request, res: Response) {
  const userId = req.user?.userId;
  if (!userId) return res.status(401).json({ message: 'Authentication required.' });

  const resourceId = getResourceId(req);
  if (!Types.ObjectId.isValid(resourceId)) {
    return res.status(400).json({ message: 'Invalid resource ID.' });
  }

  const body = req.body || {};
  const updates: { title?: string; description?: string } = {};

  if (body.title !== undefined) {
    if (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > 120) {
      return res.status(400).json({ message: 'Enter a valid title of up to 120 characters.' });
    }
    updates.title = body.title.trim();
  }

  if (body.description !== undefined) {
    if (typeof body.description !== 'string' || body.description.trim().length > 500) {
      return res.status(400).json({ message: 'Description must be 500 characters or fewer.' });
    }
    updates.description = body.description.trim();
  }

  if (!Object.keys(updates).length) {
    return res.status(400).json({ message: 'No valid changes supplied.' });
  }

  try {
    const resource = await Resource.findOneAndUpdate(
      { _id: resourceId, uploadedBy: userId, status: 'ready' },
      { $set: updates },
      { new: true, runValidators: true }
    );

    if (!resource) {
      return res.status(404).json({ message: 'Resource not found or you are not its uploader.' });
    }

    return res.status(200).json({ resource: toResourceDto(resource) });
  } catch (error) {
    console.error('[Resources] Update failed:', error);
    return res.status(500).json({ message: 'Unable to update this resource.' });
  }
}

export async function deleteResource(req: Request, res: Response) {
  const userId = req.user?.userId;
  if (!userId) return res.status(401).json({ message: 'Authentication required.' });

  const resourceId = getResourceId(req);
  if (!Types.ObjectId.isValid(resourceId)) {
    return res.status(400).json({ message: 'Invalid resource ID.' });
  }

  try {
    const resource = await Resource.findOne({
      _id: resourceId,
      uploadedBy: userId,
    });

    if (!resource) {
      return res.status(404).json({ message: 'Resource not found or you are not its uploader.' });
    }

    const { client, bucket } = getR2();
    await client.send(new DeleteObjectCommand({
      Bucket: bucket,
      Key: resource.storageKey,
    }));

    if (resource.thumbnailStorageKey) {
      await client.send(new DeleteObjectCommand({
        Bucket: bucket,
        Key: resource.thumbnailStorageKey,
      }));
    }

    await Resource.deleteOne({ _id: resource._id, uploadedBy: userId });

    return res.status(200).json({ message: 'Resource deleted successfully.' });
  } catch (error) {
    console.error('[Resources] Delete failed:', error);
    return res.status(getErrorStatus(error)).json({
      message: getErrorMessage(error),
    });
  }
}
