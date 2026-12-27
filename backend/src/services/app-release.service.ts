import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getR2 } from '../config/r2';
import { AppRelease } from '../models/AppRelease';

export const APK_MIME = 'application/vnd.android.package-archive';

export async function getStorage(): Promise<{ client: S3Client; bucket: string }> {
  const r2 = await Promise.resolve(getR2() as unknown);
  return r2 as { client: S3Client; bucket: string };
}

export async function createDownloadUrl(
  release: { storageKey: string; versionName: string },
  expiresIn = 900
): Promise<string> {
  const { client, bucket } = await getStorage();
  return getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: bucket,
      Key: release.storageKey,
      ResponseContentType: APK_MIME,
      ResponseContentDisposition: `attachment; filename="StudentCentre-${release.versionName}.apk"`,
    }),
    { expiresIn }
  );
}

export async function findActiveRelease() {
  return AppRelease.findOne({ status: 'published' }).sort({ versionCode: -1 }).lean();
}

export function publicView(
  r: {
    versionCode: number;
    versionName: string;
    notes: string;
    mandatory: boolean;
    fileSize: number;
    publishedAt?: Date | null;
  },
  origin: string
) {
  return {
    versionCode: r.versionCode,
    versionName: r.versionName,
    notes: r.notes,
    mandatory: r.mandatory,
    fileSize: r.fileSize,
    publishedAt: r.publishedAt ?? null,
    downloadUrl: `${origin}/download/release/${r.versionCode}`,
  };
}
