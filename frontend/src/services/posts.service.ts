import * as FileSystem from 'expo-file-system/legacy';
import { api } from './api';

export interface PostDto {
  id: string;
  courseUnit: string;
  text: string;
  backgroundStyle?: string;
  mediaUri: string;
  mediaType: 'image' | 'video' | null;
  documentUri?: string;
  documentFileName?: string;
  documentExtension?: 'pdf' | 'docx' | 'txt' | '';
  author: {
    id: string;
    displayName: string;
    username: string;
    avatarUrl: string;
    quote?: string;
  };
  commentsCount: number;
  challengesCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PostPage {
  posts: PostDto[];
  nextCursor: string | null;
}

export async function fetchUnitPosts(
  unit: string,
  cursor?: string | null,
  search?: string
): Promise<PostPage> {
  const normalizedSearch = search?.trim();
  const { data } = await api.get<PostPage>('/posts', {
    params: {
      unit,
      ...(cursor ? { cursor } : {}),
      ...(normalizedSearch ? { search: normalizedSearch } : {}),
    },
  });
  return data;
}

export async function fetchPostById(postId: string): Promise<PostDto> {
  const { data } = await api.get<{ post: PostDto }>(
    `/posts/${encodeURIComponent(postId)}`
  );
  return data.post;
}

function addLocalMedia(form: FormData, mediaUri?: string) {
  if (!mediaUri) return;
  if (!mediaUri.startsWith('file://') && !mediaUri.startsWith('content://')) {
    throw new Error('Please select the media again before publishing.');
  }

  const path = mediaUri.split('?')[0];
  const extension = path.split('.').pop()?.toLowerCase() || 'jpg';
  const mimeTypeByExtension: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
  };
  const type = mimeTypeByExtension[extension] || 'image/jpeg';
  form.append('media', {
    uri: mediaUri,
    name: `post-media-${Date.now()}.${mimeTypeByExtension[extension] ? extension : 'jpg'}`,
    type,
  } as any);
}

interface PostDocumentUploadUrlResponse {
  uploadId: string;
  uploadUrl: string;
  method: 'PUT';
  headers: { 'Content-Type': string };
  expiresIn: number;
}

async function uploadPostDocument(
  documentUri?: string,
  fileName?: string
): Promise<string | undefined> {
  if (!documentUri) return undefined;

  if (!documentUri.startsWith('file://') && !documentUri.startsWith('content://')) {
    throw new Error('Please select the document again before publishing.');
  }

  const safeName = (fileName || 'document').trim();
  const extension = safeName.split('.').pop()?.toLowerCase() || '';
  const mimeTypeByExtension: Record<string, string> = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    txt: 'text/plain',
  };
  const mimeType = mimeTypeByExtension[extension];

  if (!mimeType) {
    throw new Error('Only PDF, DOCX, and TXT documents are supported.');
  }

  const fileInfo = await FileSystem.getInfoAsync(documentUri);
  if (!fileInfo.exists || typeof fileInfo.size !== 'number' || fileInfo.size < 1) {
    throw new Error('The selected document could not be read. Please select it again.');
  }
  if (fileInfo.size > 50 * 1024 * 1024) {
    throw new Error('The document must not exceed 50 MB.');
  }

  const { data: upload } = await api.post<PostDocumentUploadUrlResponse>(
    '/posts/document-upload-url',
    {
      fileName: safeName,
      mimeType,
      fileSize: fileInfo.size,
    }
  );

  const result = await FileSystem.uploadAsync(
    upload.uploadUrl,
    documentUri,
    {
      httpMethod: 'PUT',
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      headers: upload.headers,
    }
  );

  if (result.status < 200 || result.status >= 300) {
    throw new Error('Document upload failed. Please try again.');
  }

  await api.post(
    `/posts/document-uploads/${encodeURIComponent(upload.uploadId)}/complete`
  );

  return upload.uploadId;
}

function createPostForm(
  courseUnit: string,
  text: string,
  mediaUri?: string,
  removeMedia = false,
  backgroundStyle?: string,
  documentUploadId?: string,
  removeDocument = false
) {
  const form = new FormData();
  form.append('courseUnit', courseUnit);
  form.append('text', text);
  if (removeMedia) form.append('removeMedia', 'true');
  if (removeDocument) form.append('removeDocument', 'true');
  if (backgroundStyle) form.append('backgroundStyle', backgroundStyle);
  if (documentUploadId) form.append('documentUploadId', documentUploadId);
  addLocalMedia(form, mediaUri);
  return form;
}

const multipartHeaders = { headers: { 'Content-Type': 'multipart/form-data' } };

export async function createUnitPost(
  courseUnit: string,
  text: string,
  mediaUri?: string,
  backgroundStyle?: string,
  documentUri?: string,
  documentFileName?: string
): Promise<PostDto> {
  const documentUploadId = await uploadPostDocument(documentUri, documentFileName);
  const { data } = await api.post<{ post: PostDto }>(
    '/posts',
    createPostForm(courseUnit, text, mediaUri, false, backgroundStyle, documentUploadId),
    multipartHeaders
  );
  return data.post;
}

export async function updateUnitPost(
  postId: string,
  courseUnit: string,
  text: string,
  mediaUri?: string,
  removeMedia = false,
  backgroundStyle?: string,
  documentUri?: string,
  documentFileName?: string,
  removeDocument = false
): Promise<PostDto> {
  const documentUploadId = await uploadPostDocument(documentUri, documentFileName);
  const form = createPostForm(
    courseUnit, text, undefined, removeMedia, backgroundStyle,
    documentUploadId, removeDocument
  );
  if (mediaUri?.startsWith('file://') || mediaUri?.startsWith('content://')) {
    addLocalMedia(form, mediaUri);
  }
  const { data } = await api.patch<{ post: PostDto }>(`/posts/${encodeURIComponent(postId)}`, form, multipartHeaders);
  return data.post;
}

export async function deleteUnitPost(postId: string): Promise<void> {
  await api.delete(`/posts/${encodeURIComponent(postId)}`);
}

export type PostDiscussionKind = 'comment' | 'challenge';

export interface PostDiscussionDto {
  id: string;
  postId: string;
  kind: PostDiscussionKind;
  author: string;
  authorId: string;
  username: string;
  avatar: string;
  text: string;
  createdAt: string;
  updatedAt: string;
  replies: PostDiscussionDto[];
}

export interface PostDiscussionPage {
  discussions: PostDiscussionDto[];
  totalCount: number;
  hasMore: boolean;
  nextCursor: string | null;
}

export interface PostDiscussionPageOptions {
  cursor?: string | null;
  targetDiscussionId?: string;
}

export async function fetchPostDiscussions(
  postId: string,
  kind: PostDiscussionKind,
  options: PostDiscussionPageOptions = {}
): Promise<PostDiscussionPage> {
  const { data } = await api.get<PostDiscussionPage>(
    `/posts/${encodeURIComponent(postId)}/discussions`,
    {
      params: {
        kind,
        ...(options.cursor ? { cursor: options.cursor } : {}),
        ...(options.targetDiscussionId
          ? { targetDiscussionId: options.targetDiscussionId }
          : {}),
      },
    }
  );
  return data;
}

export async function createPostDiscussion(
  postId: string,
  kind: PostDiscussionKind,
  text: string,
  parentId?: string
): Promise<PostDiscussionDto> {
  const { data } = await api.post<{ discussion: PostDiscussionDto }>(
    `/posts/${encodeURIComponent(postId)}/discussions`,
    { kind, text, ...(parentId ? { parentId } : {}) }
  );
  return data.discussion;
}

export async function updatePostDiscussion(
  postId: string,
  discussionId: string,
  text: string
): Promise<PostDiscussionDto> {
  const { data } = await api.patch<{ discussion: PostDiscussionDto }>(
    `/posts/${encodeURIComponent(postId)}/discussions/${encodeURIComponent(discussionId)}`,
    { text }
  );
  return data.discussion;
}

export async function deletePostDiscussion(
  postId: string,
  discussionId: string
): Promise<void> {
  await api.delete(
    `/posts/${encodeURIComponent(postId)}/discussions/${encodeURIComponent(discussionId)}`
  );
}
