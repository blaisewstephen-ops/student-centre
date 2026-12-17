import { api } from './api';
import * as FileSystem from 'expo-file-system/legacy';

export interface ResourceUploader {
  id: string;
  displayName?: string;
  username?: string;
  avatarUrl?: string | null;
}

export interface CourseResource {
  id: string;
  institution: string;
  courseUnit: string;
  title: string;
  description: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  thumbnailUrl?: string;
  uploadedBy: ResourceUploader;
  createdAt: string;
  updatedAt: string;
}

interface UploadUrlResponse {
  resourceId: string;
  uploadUrl: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresIn: number;
  maxFileSize: number;
}

export async function fetchUnitResources(
  courseUnit: string
): Promise<CourseResource[]> {
  const { data } = await api.get<{ resources: CourseResource[] }>(
    '/resources',
    { params: { courseUnit } }
  );

  return data.resources || [];
}

export async function uploadCourseResource(params: {
  courseUnit: string;
  title: string;
  description: string;
  fileUri: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  thumbnailUri?: string | null;
}): Promise<CourseResource> {
  const {
    courseUnit,
    title,
    description,
    fileUri,
    fileName,
    mimeType,
    fileSize,
    thumbnailUri,
  } = params;

  if (!fileUri || !fileName || !mimeType || !fileSize) {
    throw new Error('The selected file is missing required information.');
  }

  if (fileSize > 50 * 1024 * 1024) {
    throw new Error('The maximum upload size is 50 MB.');
  }

  const { data: upload } = await api.post<UploadUrlResponse>(
    '/resources/upload-url',
    {
      courseUnit,
      title,
      description,
      fileName,
      mimeType,
      fileSize,
    }
  );

  const result = await FileSystem.uploadAsync(
    upload.uploadUrl,
    fileUri,
    {
      httpMethod: 'PUT',
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      headers: {
        'Content-Type': mimeType,
      },
    }
  );

  if (result.status < 200 || result.status >= 300) {
    throw new Error(
      `File transfer failed (HTTP ${result.status}).`
    );
  }

  if (thumbnailUri) {
    const thumbnailInfo = await FileSystem.getInfoAsync(thumbnailUri);
    const thumbnailSize =
      thumbnailInfo.exists && 'size' in thumbnailInfo
        ? thumbnailInfo.size || 0
        : 0;

    if (thumbnailSize < 1 || thumbnailSize > 5 * 1024 * 1024) {
      throw new Error('The thumbnail must be between 1 byte and 5 MB.');
    }

    const thumbnailPath = thumbnailUri.split('?')[0].toLowerCase();
    const thumbnailExtension = thumbnailPath.match(/\.([a-z0-9]+)$/)?.[1];

    if (
      thumbnailExtension &&
      !['jpg', 'jpeg', 'png', 'webp'].includes(thumbnailExtension)
    ) {
      throw new Error('Thumbnail format must be JPG, PNG, or WebP.');
    }

    const thumbnailMimeType =
      thumbnailExtension === 'png'
        ? 'image/png'
        : thumbnailExtension === 'webp'
          ? 'image/webp'
          : 'image/jpeg';

    const { data: thumbnailUpload } = await api.post<{
      uploadUrl: string;
      method: 'PUT';
      headers: Record<string, string>;
      expiresIn: number;
      maxFileSize: number;
    }>(
      `/resources/${upload.resourceId}/thumbnail-upload-url`,
      {
        mimeType: thumbnailMimeType,
        fileSize: thumbnailSize,
      }
    );

    const thumbnailResult = await FileSystem.uploadAsync(
      thumbnailUpload.uploadUrl,
      thumbnailUri,
      {
        httpMethod: 'PUT',
        uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
        headers: { 'Content-Type': thumbnailMimeType },
      }
    );

    if (
      thumbnailResult.status < 200 ||
      thumbnailResult.status >= 300
    ) {
      throw new Error(
        `Thumbnail transfer failed (HTTP ${thumbnailResult.status}).`
      );
    }

    await api.post(
      `/resources/${upload.resourceId}/thumbnail-complete`
    );
  }

  const { data: completed } = await api.post<{
    resource: CourseResource;
  }>(`/resources/${upload.resourceId}/complete`);

  return completed.resource;
}

export async function getResourceDownloadUrl(
  resourceId: string
): Promise<string> {
  const { data } = await api.get<{
    downloadUrl: string;
    expiresIn: number;
  }>(`/resources/${resourceId}/download-url`);

  if (!data.downloadUrl) {
    throw new Error('A download link could not be created.');
  }

  return data.downloadUrl;
}

export async function updateCourseResource(
  resourceId: string,
  updates: { title?: string; description?: string }
): Promise<CourseResource> {
  const { data } = await api.patch<{ resource: CourseResource }>(
    `/resources/${resourceId}`,
    updates
  );

  return data.resource;
}

export async function deleteCourseResource(
  resourceId: string
): Promise<void> {
  await api.delete(`/resources/${resourceId}`);
}


export interface ResourceCommentDto {
  id: string;
  resourceId: string;
  author: string;
  authorId: string;
  username?: string;
  avatar: string;
  text: string;
  createdAt: string;
  updatedAt: string;
  replies: ResourceCommentDto[];
}

export async function fetchResourceComments(
  resourceId: string
): Promise<ResourceCommentDto[]> {
  const { data } = await api.get<{
    comments: ResourceCommentDto[];
  }>(`/resources/${resourceId}/comments`);

  return data.comments || [];
}

export async function createResourceComment(
  resourceId: string,
  params: { text: string; parentCommentId?: string }
): Promise<ResourceCommentDto> {
  const { data } = await api.post<{
    comment: ResourceCommentDto;
  }>(`/resources/${resourceId}/comments`, params);

  return data.comment;
}

export async function updateResourceComment(
  resourceId: string,
  commentId: string,
  text: string
): Promise<ResourceCommentDto> {
  const { data } = await api.patch<{
    comment: ResourceCommentDto;
  }>(
    `/resources/${resourceId}/comments/${commentId}`,
    { text }
  );

  return data.comment;
}

export async function deleteResourceComment(
  resourceId: string,
  commentId: string
): Promise<void> {
  await api.delete(
    `/resources/${resourceId}/comments/${commentId}`
  );
}
