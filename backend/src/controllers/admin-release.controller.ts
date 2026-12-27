import type { Request, Response } from 'express';
import { randomBytes } from 'crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Types } from 'mongoose';
import { AppRelease } from '../models/AppRelease';
import type { AppReleaseStatus } from '../models/AppRelease';
import { APK_MIME, getStorage } from '../services/app-release.service';

const LOCKED_STATUSES: AppReleaseStatus[] = ['published', 'superseded', 'withdrawn'];
const MIN_APK_BYTES = 1_000_000;
const MAX_APK_BYTES = 500_000_000;
const VERSION_NAME = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,29}$/;
const UPLOAD_SECONDS = 30 * 60;

interface ReleaseLike {
  _id: unknown;
  versionCode: number;
  versionName: string;
  notes: string;
  mandatory: boolean;
  status: string;
  fileName: string;
  fileSize: number;
  sha256?: string | null;
  publishedAt?: Date | null;
  createdAt?: Date;
}

function adminView(r: ReleaseLike) {
  return {
    id: String(r._id),
    versionCode: r.versionCode,
    versionName: r.versionName,
    notes: r.notes,
    mandatory: r.mandatory,
    status: r.status,
    isActive: r.status === 'published',
    fileName: r.fileName,
    fileSize: r.fileSize,
    sha256: r.sha256 ?? null,
    publishedAt: r.publishedAt ?? null,
    createdAt: r.createdAt ?? null,
  };
}

async function removeObject(key: string): Promise<void> {
  const { client, bucket } = await getStorage();
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

// true = starts with the ZIP signature (every APK does), false = it does not,
// null = could not be checked (never blocks the upload on a technical error).
async function looksLikeZip(
  client: S3Client,
  bucket: string,
  key: string
): Promise<boolean | null> {
  try {
    const out = await client.send(
      new GetObjectCommand({ Bucket: bucket, Key: key, Range: 'bytes=0-3' })
    );
    const body = out.Body as unknown as
      | { transformToByteArray?: () => Promise<Uint8Array> }
      | undefined;
    if (!body || !body.transformToByteArray) return null;
    const b = await body.transformToByteArray();
    return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
  } catch {
    return null;
  }
}

async function highestLockedCode(): Promise<number | null> {
  const highest = await AppRelease.findOne({ status: { $in: LOCKED_STATUSES } })
    .sort({ versionCode: -1 })
    .select('versionCode')
    .lean();
  return highest ? highest.versionCode : null;
}

function releaseId(req: Request): string | null {
  const id = String(req.params.id || '');
  return Types.ObjectId.isValid(id) ? id : null;
}

export async function listReleases(_req: Request, res: Response): Promise<void> {
  const releases = await AppRelease.find().sort({ versionCode: -1 }).limit(100).lean();
  res.json({ releases: releases.map((r) => adminView(r)) });
}

export async function createUploadUrl(req: Request, res: Response): Promise<void> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const versionCode = Number(body.versionCode);
  const versionName = typeof body.versionName === 'string' ? body.versionName.trim() : '';
  const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 2000) : '';
  const mandatory = body.mandatory === true;
  const fileSize = Number(body.fileSize);

  if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 2_000_000_000) {
    res.status(400).json({ message: 'Version code must be a whole number of at least 1.' });
    return;
  }
  if (!VERSION_NAME.test(versionName)) {
    res.status(400).json({ message: 'Version name can use letters, numbers and . + _ - only.' });
    return;
  }
  if (Number.isFinite(fileSize) && fileSize > MAX_APK_BYTES) {
    res.status(400).json({ message: 'That file is too large to be the app.' });
    return;
  }

  const highest = await highestLockedCode();
  if (highest !== null && versionCode <= highest) {
    res.status(409).json({
      message: `Version code must be higher than ${highest}, the highest already released.`,
    });
    return;
  }

  // Anything left with this code is an unfinished upload: replace it.
  const stale = await AppRelease.findOne({ versionCode });
  if (stale) {
    await removeObject(stale.storageKey).catch(() => undefined);
    await stale.deleteOne();
  }

  const storageKey = `releases/${versionCode}-${randomBytes(6).toString('hex')}.apk`;
  const release = await AppRelease.create({
    versionCode,
    versionName,
    notes,
    mandatory,
    status: 'pending',
    storageKey,
    fileName: `StudentCentre-${versionName}.apk`,
    fileSize: 0,
    createdBy: new Types.ObjectId(String(res.locals.admin.id)),
  });

  const { client, bucket } = await getStorage();
  const uploadUrl = await getSignedUrl(
    client,
    new PutObjectCommand({ Bucket: bucket, Key: storageKey, ContentType: APK_MIME }),
    { expiresIn: UPLOAD_SECONDS }
  );

  res.status(201).json({
    release: adminView(release),
    uploadUrl,
    contentType: APK_MIME,
    expiresInSeconds: UPLOAD_SECONDS,
  });
}

export async function completeUpload(req: Request, res: Response): Promise<void> {
  const id = releaseId(req);
  const release = id ? await AppRelease.findById(id) : null;
  if (!release) {
    res.status(404).json({ message: 'Release not found.' });
    return;
  }
  if (release.status !== 'pending' && release.status !== 'draft') {
    res.status(409).json({ message: 'This release is already published.' });
    return;
  }

  const { client, bucket } = await getStorage();
  let size = 0;
  try {
    const head = await client.send(
      new HeadObjectCommand({ Bucket: bucket, Key: release.storageKey })
    );
    size = Number(head.ContentLength ?? 0);
  } catch {
    res.status(400).json({ message: 'The APK was not found in storage. Upload it first.' });
    return;
  }
  if (size < MIN_APK_BYTES || size > MAX_APK_BYTES) {
    res.status(400).json({ message: 'The uploaded file is not the size of an app.' });
    return;
  }
  if ((await looksLikeZip(client, bucket, release.storageKey)) === false) {
    res.status(400).json({ message: 'The uploaded file is not an APK.' });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const sha =
    typeof body.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(body.sha256)
      ? body.sha256.toLowerCase()
      : undefined;

  release.fileSize = size;
  if (sha) release.sha256 = sha;
  release.status = 'draft';
  await release.save();
  res.json({ release: adminView(release) });
}

export async function publishRelease(req: Request, res: Response): Promise<void> {
  const id = releaseId(req);
  const release = id ? await AppRelease.findById(id) : null;
  if (!release) {
    res.status(404).json({ message: 'Release not found.' });
    return;
  }
  if (release.status !== 'draft') {
    res.status(409).json({ message: 'Only an uploaded draft can be published.' });
    return;
  }

  const highest = await highestLockedCode();
  if (highest !== null && release.versionCode <= highest) {
    res.status(409).json({
      message: `Version code must be higher than ${highest}, the highest already released.`,
    });
    return;
  }

  await AppRelease.updateMany({ status: 'published' }, { $set: { status: 'superseded' } });
  release.status = 'published';
  release.publishedAt = new Date();
  release.publishedBy = new Types.ObjectId(String(res.locals.admin.id));
  await release.save();
  res.json({ release: adminView(release) });
}

export async function withdrawRelease(req: Request, res: Response): Promise<void> {
  const id = releaseId(req);
  const release = id ? await AppRelease.findById(id) : null;
  if (!release) {
    res.status(404).json({ message: 'Release not found.' });
    return;
  }
  if (release.status !== 'published') {
    res.status(409).json({ message: 'Only the active release can be withdrawn.' });
    return;
  }
  release.status = 'withdrawn';
  await release.save();
  res.json({ release: adminView(release) });
}

export async function updateRelease(req: Request, res: Response): Promise<void> {
  const id = releaseId(req);
  const release = id ? await AppRelease.findById(id) : null;
  if (!release || release.status === 'pending') {
    res.status(404).json({ message: 'Release not found.' });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (typeof body.notes === 'string') release.notes = body.notes.trim().slice(0, 2000);
  if (typeof body.mandatory === 'boolean') release.mandatory = body.mandatory;
  await release.save();
  res.json({ release: adminView(release) });
}

export async function deleteRelease(req: Request, res: Response): Promise<void> {
  const id = releaseId(req);
  const release = id ? await AppRelease.findById(id) : null;
  if (!release) {
    res.status(404).json({ message: 'Release not found.' });
    return;
  }
  if (release.status !== 'pending' && release.status !== 'draft') {
    res.status(409).json({ message: 'Only unpublished drafts can be deleted.' });
    return;
  }
  await removeObject(release.storageKey).catch(() => undefined);
  await release.deleteOne();
  res.json({ ok: true });
}
