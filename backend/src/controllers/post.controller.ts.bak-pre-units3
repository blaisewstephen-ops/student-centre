import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { PutObjectCommand, HeadObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Types } from 'mongoose';
import type { UploadApiResponse } from 'cloudinary';
import { AcademicProfile } from '../models/AcademicProfile';
import { Post, IPost } from '../models/Post';
import { User } from '../models/User';
import { PostDiscussion } from '../models/PostDiscussion';
import { decodePostCursor, encodePostCursor, matchOwnedCourseUnit, normalizeCourseUnitKey, validatePostInput } from '../utils/posts';
import { cloudinary } from '../config/cloudinary';
import { getR2 } from '../config/r2';
import {
  PostDocumentUpload,
  PostDocumentMimeType,
} from '../models/PostDocumentUpload';

const MAX_FEED_SIZE = 5;

function getProfileUnits(profile: { mainUnits: string[]; commonUnits: string[]; otherUnits?: string[] }) {
  return [...profile.mainUnits, ...profile.commonUnits, ...(profile.otherUnits || [])];
}

async function getOwnedCourseUnit(userId: string, requested: string) {
  const profile = await AcademicProfile.findOne({ user: userId }).select('mainUnits commonUnits otherUnits');
  if (!profile) return null;
  return matchOwnedCourseUnit(getProfileUnits(profile), requested);
}

function toPostDto(
  post: IPost & { author?: any },
  counts: { commentsCount?: number; challengesCount?: number } = {}
) {
  const author = post.author && typeof post.author === 'object' ? post.author : null;
  return {
    id: post._id.toString(),
    courseUnit: post.courseUnit,
    text: post.text,
    backgroundStyle: post.backgroundStyle || '',
    mediaUri: post.mediaUrl || '',
    mediaType: post.mediaResourceType || null,
    documentUri: post.documentStorageKey ? `/api/posts/${post._id}/document` : post.documentUrl || '',
    documentFileName: post.documentFileName || '',
    documentExtension: post.documentExtension || '',
    author: {
      id: author?._id?.toString() || '',
      displayName: author?.displayName || 'Student',
      username: author?.username || '',
      avatarUrl: author?.avatarUrl || '',
      quote: author?.quote || '',
    },
    commentsCount: counts.commentsCount || 0,
    challengesCount: counts.challengesCount || 0,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
  };
}

function getPostFiles(req: Request) {
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  return {
    media: files?.media?.[0],
    document: files?.document?.[0],
  };
}

function getDocumentExtension(file: Express.Multer.File): 'pdf' | 'docx' | 'txt' | '' {
  const extension = file.originalname.split('.').pop()?.toLowerCase();
  if (extension === 'pdf' || extension === 'docx' || extension === 'txt') return extension;
  return '';
}

async function uploadDocument(file: Express.Multer.File): Promise<UploadApiResponse> {
  const extension = getDocumentExtension(file);
  if (!extension) throw new Error('UNSUPPORTED_POST_DOCUMENT_EXTENSION');

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: 'student-centre/posts/documents',
        resource_type: 'raw',
        format: extension,
        public_id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      },
      (error, result) => {
        if (error || !result) {
          reject(new Error('POST_DOCUMENT_UPLOAD_FAILED'));
          return;
        }
        resolve(result);
      }
    );
    stream.end(file.buffer);
  });
}

async function consumePostDocumentUpload(uploadId: string, userId: string) {
  if (!Types.ObjectId.isValid(uploadId)) return null;
  return PostDocumentUpload.findOneAndUpdate(
    {
      _id: uploadId,
      uploadedBy: userId,
      status: 'ready',
      expiresAt: { $gt: new Date() },
    },
    { $set: { status: 'consumed' } },
    { new: true }
  );
}

async function restorePostDocumentUpload(uploadId: Types.ObjectId) {
  await PostDocumentUpload.updateOne(
    { _id: uploadId, status: 'consumed' },
    {
      $set: {
        status: 'ready',
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      },
    }
  );
}

async function removeR2PostDocument(storageKey: string) {
  if (!storageKey) return;
  try {
    const { client, bucket } = getR2();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: storageKey }));
  } catch (error) {
    console.error('[Posts] R2 document cleanup failed:', error);
  }
}

async function removeDocument(documentPublicId: string) {
  if (!documentPublicId) return;
  try {
    await cloudinary.uploader.destroy(documentPublicId, {
      resource_type: 'raw',
      invalidate: true,
    });
  } catch {
    console.error('[Posts] Document cleanup failed');
  }
}

async function uploadMedia(file: Express.Multer.File): Promise<UploadApiResponse> {
  const resourceType = file.mimetype.startsWith('video/') ? 'video' : 'image';
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: 'student-centre/posts',
        resource_type: resourceType,
        allowed_formats: ['jpg', 'jpeg', 'png', 'webp', 'mp4', 'mov', 'webm'],
      },
      (error, result) => {
        if (error || !result) {
          reject(new Error('POST_MEDIA_UPLOAD_FAILED'));
          return;
        }
        resolve(result);
      }
    );
    stream.end(file.buffer);
  });
}

async function removeMedia(post: Pick<IPost, 'mediaPublicId' | 'mediaResourceType'>) {
  if (!post.mediaPublicId || !post.mediaResourceType) return;
  try {
    await cloudinary.uploader.destroy(post.mediaPublicId, {
      resource_type: post.mediaResourceType,
      invalidate: true,
    });
  } catch {
    // Database state is authoritative; a failed cleanup can be retried operationally.
    console.error('[Posts] Media cleanup failed');
  }
}

export async function getUnitPosts(req: Request, res: Response) {
  const requested = typeof req.query.unit === 'string' ? req.query.unit : '';
  if (!requested.trim() || requested.length > 60) {
    return res.status(400).json({ message: 'Choose a valid course unit.' });
  }

  const search = typeof req.query.search === 'string'
    ? req.query.search.trim()
    : '';
  if (search.length > 100) {
    return res.status(400).json({ message: 'Search must be 100 characters or fewer.' });
  }

  try {
    const courseUnit = await getOwnedCourseUnit(req.user!.userId, requested);
    if (!courseUnit) {
      return res.status(404).json({ message: 'Course unit not found in your profile.' });
    }

    const cursorValue = typeof req.query.cursor === 'string' ? req.query.cursor : '';
    const cursor = cursorValue ? decodePostCursor(cursorValue) : null;
    if (cursorValue && !cursor) return res.status(400).json({ message: 'Invalid posts page cursor.' });

    const filter: Record<string, any> = {
      courseUnitKey: normalizeCourseUnitKey(courseUnit),
    };
    const conditions: Record<string, any>[] = [];

    if (cursor) {
      conditions.push({
        $or: [
          { createdAt: { $lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, _id: { $lt: new Types.ObjectId(cursor.id) } },
        ],
      });
    }

    if (search) {
      // Treat user input literally so regex metacharacters cannot alter the query.
      const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const searchRegex = new RegExp(escapedSearch, 'i');

      const matchingAuthors = await User.find({
        $or: [
          { displayName: searchRegex },
          { username: searchRegex },
        ],
      }).select('_id').lean().exec();

      conditions.push({
        $or: [
          { text: searchRegex },
          { documentFileName: searchRegex },
          { author: { $in: matchingAuthors.map((author) => author._id) } },
        ],
      });
    }

    if (conditions.length) {
      filter.$and = conditions;
    }

    const result = await Post.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(MAX_FEED_SIZE + 1)
      .populate('author', 'displayName username avatarUrl quote')
      .exec();
    const hasMore = result.length > MAX_FEED_SIZE;
    const posts = result.slice(0, MAX_FEED_SIZE);
    const lastPost = posts[posts.length - 1];
    const nextCursor = hasMore && lastPost ? encodePostCursor(lastPost.createdAt, lastPost._id.toString()) : null;

    const discussionCounts = posts.length
      ? await PostDiscussion.aggregate([
          {
            $match: {
              post: { $in: posts.map((post) => post._id) },
              parentDiscussion: null,
            },
          },
          {
            $group: {
              _id: { post: '$post', kind: '$kind' },
              count: { $sum: 1 },
            },
          },
        ])
      : [];

    const countsByPost = new Map<string, { commentsCount: number; challengesCount: number }>();
    for (const item of discussionCounts) {
      const postKey = item._id.post.toString();
      const counts = countsByPost.get(postKey) || { commentsCount: 0, challengesCount: 0 };
      if (item._id.kind === 'comment') counts.commentsCount = item.count;
      if (item._id.kind === 'challenge') counts.challengesCount = item.count;
      countsByPost.set(postKey, counts);
    }

    return res.status(200).json({
      posts: posts.map((post) =>
        toPostDto(
          post as IPost & { author?: any },
          countsByPost.get(post._id.toString())
        )
      ),
      nextCursor,
    });
  } catch (error) {
    console.error('[Posts] Feed load failed:', error);
    return res.status(500).json({ message: 'Unable to load posts for this course unit.' });
  }
}

export async function getPostById(req: Request, res: Response) {
  const postId = Array.isArray(req.params.postId)
    ? req.params.postId[0]
    : req.params.postId;

  if (!postId || !Types.ObjectId.isValid(postId)) {
    return res.status(404).json({ message: 'Post not found.' });
  }

  try {
    const post = await Post.findById(postId)
      .populate('author', 'displayName username avatarUrl quote')
      .exec();

    if (!post) {
      return res.status(404).json({ message: 'Post not found.' });
    }

    const ownedUnit = await getOwnedCourseUnit(
      req.user!.userId,
      post.courseUnit
    );

    if (
      !ownedUnit ||
      normalizeCourseUnitKey(ownedUnit) !== post.courseUnitKey
    ) {
      return res.status(404).json({ message: 'Post not found.' });
    }

    const [commentsCount, challengesCount] = await Promise.all([
      PostDiscussion.countDocuments({
        post: post._id,
        parentDiscussion: null,
        kind: 'comment',
      }),
      PostDiscussion.countDocuments({
        post: post._id,
        parentDiscussion: null,
        kind: 'challenge',
      }),
    ]);

    return res.status(200).json({
      post: toPostDto(
        post as IPost & { author?: any },
        { commentsCount, challengesCount }
      ),
    });
  } catch (error) {
    console.error('[Posts] Single post load failed:', error);
    return res.status(500).json({ message: 'Unable to load this post.' });
  }
}

export async function createPost(req: Request, res: Response) {
  const { media, document } = getPostFiles(req);
  const documentUploadId = typeof req.body?.documentUploadId === 'string'
    ? req.body.documentUploadId.trim()
    : '';
  const validation = validatePostInput(
    req.body,
    Boolean(media),
    Boolean(document || documentUploadId)
  );
  if (!validation.valid) return res.status(400).json({ message: validation.error });

  let uploadedMedia: UploadApiResponse | undefined;
  let uploadedDocument: UploadApiResponse | undefined;
  let consumedDocumentUpload: any;
  let createdPost: IPost | undefined;

  try {
    const courseUnit = await getOwnedCourseUnit(req.user!.userId, validation.value.courseUnit);
    if (!courseUnit) {
      return res.status(404).json({ message: 'Course unit not found in your profile.' });
    }

    if (media) {
      try {
        uploadedMedia = await uploadMedia(media);
      } catch {
        return res.status(503).json({ message: 'Media upload is temporarily unavailable. Please try again.' });
      }
    }

    if (document) {
      try {
        uploadedDocument = await uploadDocument(document);
      } catch {
        if (uploadedMedia) {
          await removeMedia({
            mediaPublicId: uploadedMedia.public_id,
            mediaResourceType: uploadedMedia.resource_type === 'video' ? 'video' : 'image',
          });
        }
        return res.status(503).json({ message: 'Document upload is temporarily unavailable. Please try again.' });
      }
    }

    if (documentUploadId) {
      consumedDocumentUpload = await consumePostDocumentUpload(
        documentUploadId,
        req.user!.userId
      );
      if (!consumedDocumentUpload) {
        if (uploadedMedia) {
          await removeMedia({
            mediaPublicId: uploadedMedia.public_id,
            mediaResourceType: uploadedMedia.resource_type === 'video' ? 'video' : 'image',
          });
        }
        return res.status(404).json({ message: 'Verified document upload not found or expired.' });
      }
    }

    const extension = document
      ? getDocumentExtension(document)
      : consumedDocumentUpload?.fileName.split('.').pop()?.toLowerCase() || '';
    const post = await Post.create({
      author: new Types.ObjectId(req.user!.userId),
      courseUnit,
      courseUnitKey: normalizeCourseUnitKey(courseUnit),
      text: validation.value.text,
      backgroundStyle: validation.value.backgroundStyle,
      mediaUrl: uploadedMedia?.secure_url || '',
      mediaPublicId: uploadedMedia?.public_id || '',
      mediaResourceType: uploadedMedia?.resource_type === 'video' ? 'video' : uploadedMedia ? 'image' : '',
      documentUrl: uploadedDocument?.secure_url || '',
      documentStorageKey: consumedDocumentUpload?.storageKey || '',
      documentPublicId: uploadedDocument?.public_id || '',
      documentFileName: consumedDocumentUpload?.fileName || document?.originalname || '',
      documentExtension: extension,
    });
    createdPost = post;

    await post.populate('author', 'displayName username avatarUrl quote');
    return res.status(201).json({ post: toPostDto(post as IPost & { author?: any }) });
  } catch (error) {
    let safeToRemoveUploads = !createdPost;
    if (createdPost) {
      try {
        await Post.deleteOne({ _id: createdPost._id, author: req.user!.userId });
        safeToRemoveUploads = true;
      } catch {
        console.error('[Posts] Failed to roll back an incomplete post create');
      }
    }
    if (safeToRemoveUploads && uploadedMedia) {
      await removeMedia({
        mediaPublicId: uploadedMedia.public_id,
        mediaResourceType: uploadedMedia.resource_type === 'video' ? 'video' : 'image',
      });
    }
    if (safeToRemoveUploads && uploadedDocument) {
      await removeDocument(uploadedDocument.public_id);
    }
    if (safeToRemoveUploads && consumedDocumentUpload) {
      await restorePostDocumentUpload(consumedDocumentUpload._id);
    }
    console.error('[Posts] Create failed:', error);
    return res.status(500).json({ message: 'Unable to publish this post.' });
  }
}

export async function updatePost(req: Request, res: Response) {
  const postId = typeof req.params.postId === 'string' ? req.params.postId : '';
  if (!Types.ObjectId.isValid(postId)) {
    return res.status(404).json({ message: 'Post not found.' });
  }

  const { media, document } = getPostFiles(req);
  const documentUploadId = typeof req.body?.documentUploadId === 'string'
    ? req.body.documentUploadId.trim()
    : '';
  const removeMediaRequested = req.body?.removeMedia === 'true';
  const removeDocumentRequested = req.body?.removeDocument === 'true';

  try {
    const post = await Post.findOne({ _id: postId, author: req.user!.userId });
    if (!post) return res.status(404).json({ message: 'Post not found.' });

    if (media && document) {
      return res.status(400).json({ message: 'Attach either media or one document, not both.' });
    }

    const replacingWithMedia = Boolean(media);
    const replacingWithDocument = Boolean(document || documentUploadId);
    const hasMedia = replacingWithMedia ||
      Boolean(post.mediaUrl && !removeMediaRequested && !replacingWithDocument);
    const hasDocument = replacingWithDocument ||
      Boolean(
        (post.documentUrl || post.documentStorageKey) &&
        !removeDocumentRequested &&
        !replacingWithMedia
      );

    const validation = validatePostInput(
      {
        courseUnit: post.courseUnit,
        text: req.body?.text,
        backgroundStyle: req.body?.backgroundStyle,
      },
      hasMedia,
      hasDocument
    );
    if (!validation.valid) return res.status(400).json({ message: validation.error });

    let uploadedMedia: UploadApiResponse | undefined;
    let uploadedDocument: UploadApiResponse | undefined;
    let consumedDocumentUpload: any;

    if (media) {
      try {
        uploadedMedia = await uploadMedia(media);
      } catch {
        return res.status(503).json({ message: 'Media upload is temporarily unavailable. Please try again.' });
      }
    }
    if (document) {
      try {
        uploadedDocument = await uploadDocument(document);
      } catch {
        return res.status(503).json({ message: 'Document upload is temporarily unavailable. Please try again.' });
      }
    }

    if (documentUploadId) {
      consumedDocumentUpload = await consumePostDocumentUpload(
        documentUploadId,
        req.user!.userId
      );
      if (!consumedDocumentUpload) {
        if (uploadedMedia) {
          await removeMedia({
            mediaPublicId: uploadedMedia.public_id,
            mediaResourceType: uploadedMedia.resource_type === 'video' ? 'video' : 'image',
          });
        }
        return res.status(404).json({ message: 'Verified document upload not found or expired.' });
      }
    }

    const previousMedia = post.mediaPublicId
      ? { mediaPublicId: post.mediaPublicId, mediaResourceType: post.mediaResourceType }
      : null;
    const previousDocumentPublicId = post.documentPublicId;
    const previousDocumentStorageKey = post.documentStorageKey;

    post.text = validation.value.text;
    post.backgroundStyle = validation.value.backgroundStyle;

    if (removeMediaRequested || replacingWithDocument) {
      post.mediaUrl = '';
      post.mediaPublicId = '';
      post.mediaResourceType = '';
    }
    if (removeDocumentRequested || replacingWithMedia) {
      post.documentUrl = '';
      post.documentStorageKey = '';
      post.documentPublicId = '';
      post.documentFileName = '';
      post.documentExtension = '';
    }

    if (uploadedMedia) {
      post.mediaUrl = uploadedMedia.secure_url;
      post.mediaPublicId = uploadedMedia.public_id;
      post.mediaResourceType = uploadedMedia.resource_type === 'video' ? 'video' : 'image';
    }
    if (consumedDocumentUpload) {
      post.documentUrl = '';
      post.documentStorageKey = consumedDocumentUpload.storageKey;
      post.documentPublicId = '';
      post.documentFileName = consumedDocumentUpload.fileName;
      post.documentExtension = consumedDocumentUpload.fileName.split('.').pop()?.toLowerCase() || '';
    } else if (uploadedDocument && document) {
      post.documentUrl = uploadedDocument.secure_url;
      post.documentStorageKey = '';
      post.documentPublicId = uploadedDocument.public_id;
      post.documentFileName = document.originalname;
      post.documentExtension = getDocumentExtension(document);
    }

    try {
      await post.save();
    } catch (error) {
      if (uploadedMedia) {
        await removeMedia({
          mediaPublicId: uploadedMedia.public_id,
          mediaResourceType: uploadedMedia.resource_type === 'video' ? 'video' : 'image',
        });
      }
      if (uploadedDocument) await removeDocument(uploadedDocument.public_id);
      if (consumedDocumentUpload) {
        await restorePostDocumentUpload(consumedDocumentUpload._id);
      }
      throw error;
    }

    await post.populate('author', 'displayName username avatarUrl quote');

    if (previousMedia && (uploadedMedia || removeMediaRequested || replacingWithDocument)) {
      await removeMedia(previousMedia);
    }
    if (previousDocumentPublicId && (uploadedDocument || consumedDocumentUpload || removeDocumentRequested || replacingWithMedia)) {
      await removeDocument(previousDocumentPublicId);
    }
    if (previousDocumentStorageKey && (replacingWithDocument || removeDocumentRequested || replacingWithMedia)) {
      await removeR2PostDocument(previousDocumentStorageKey);
    }

    return res.status(200).json({ post: toPostDto(post as IPost & { author?: any }) });
  } catch (error) {
    console.error('[Posts] Update failed:', error);
    return res.status(500).json({ message: 'Unable to update this post.' });
  }
}

export async function deletePost(req: Request, res: Response) {
  const postId = typeof req.params.postId === 'string' ? req.params.postId : '';
  if (!Types.ObjectId.isValid(postId)) {
    return res.status(404).json({ message: 'Post not found.' });
  }

  try {
    const post = await Post.findOneAndDelete({ _id: postId, author: req.user!.userId });
    if (!post) return res.status(404).json({ message: 'Post not found.' });

    try {
      await PostDiscussion.deleteMany({ post: post._id });
    } catch (cleanupError) {
      console.error('[Posts] Discussion cleanup failed:', cleanupError);
    }

    await removeMedia(post);
    await removeDocument(post.documentPublicId);
    await removeR2PostDocument(post.documentStorageKey);
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('[Posts] Delete failed:', error);
    return res.status(500).json({ message: 'Unable to delete this post.' });
  }
}


const POST_DOCUMENT_UPLOAD_MAX_BYTES = 50 * 1024 * 1024;
const POST_DOCUMENT_UPLOAD_URL_SECONDS = 300;

const POST_DOCUMENT_MIME_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
};

export async function createPostDocumentUploadUrl(
  req: Request,
  res: Response
) {
  try {
    const fileName = String(req.body?.fileName || '').trim().split(/[\\/]/).pop() || '';
    const mimeType = String(req.body?.mimeType || '').trim();
    const fileSize = Number(req.body?.fileSize);
    const extension = fileName.split('.').pop()?.toLowerCase() || '';

    if (
      !fileName ||
      fileName.length > 255 ||
      !Number.isSafeInteger(fileSize) ||
      fileSize < 1 ||
      fileSize > POST_DOCUMENT_UPLOAD_MAX_BYTES ||
      POST_DOCUMENT_MIME_BY_EXTENSION[extension] !== mimeType
    ) {
      return res.status(400).json({ message: 'Invalid document details.' });
    }

    const validatedMimeType = mimeType as PostDocumentMimeType;
    const { client, bucket } = getR2();
    const storageKey = `posts/documents/${randomUUID()}`;
    const now = new Date();
    const uploadExpiresAt = new Date(
      now.getTime() + POST_DOCUMENT_UPLOAD_URL_SECONDS * 1000
    );

    const upload = await PostDocumentUpload.create({
      uploadedBy: req.user!.userId,
      storageKey,
      fileName,
      mimeType: validatedMimeType,
      fileSize,
      status: 'pending',
      uploadExpiresAt,
      expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
    });

    const uploadUrl = await getSignedUrl(
      client,
      new PutObjectCommand({
        Bucket: bucket,
        Key: storageKey,
        ContentType: validatedMimeType,
        ContentLength: fileSize,
      }),
      { expiresIn: POST_DOCUMENT_UPLOAD_URL_SECONDS }
    );

    return res.status(201).json({
      uploadId: upload._id,
      uploadUrl,
      method: 'PUT',
      headers: { 'Content-Type': validatedMimeType },
      expiresIn: POST_DOCUMENT_UPLOAD_URL_SECONDS,
    });
  } catch (error) {
    console.error('[PostDocument] Create upload URL failed:', error);
    return res.status(500).json({ message: 'Could not prepare document upload.' });
  }
}

export async function completePostDocumentUpload(
  req: Request,
  res: Response
) {
  try {
    const uploadId = String(req.params.uploadId || '');
    if (!Types.ObjectId.isValid(uploadId)) {
      return res.status(400).json({ message: 'Invalid upload ID.' });
    }

    const upload = await PostDocumentUpload.findOne({
      _id: uploadId,
      uploadedBy: req.user!.userId,
      status: 'pending',
    });

    if (!upload) {
      return res.status(404).json({ message: 'Document upload not found.' });
    }

    if (upload.uploadExpiresAt.getTime() < Date.now()) {
      return res.status(410).json({ message: 'Document upload has expired.' });
    }

    const { client, bucket } = getR2();
    const object = await client.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: upload.storageKey,
      })
    );

    if (
      object.ContentLength !== upload.fileSize ||
      object.ContentType !== upload.mimeType
    ) {
      return res.status(400).json({ message: 'Uploaded document verification failed.' });
    }

    upload.status = 'ready';
    upload.expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    await upload.save();

    return res.json({
      uploadId: upload._id,
      status: 'ready',
      fileName: upload.fileName,
    });
  } catch (error) {
    console.error('[PostDocument] Complete upload failed:', error);
    return res.status(500).json({ message: 'Could not verify document upload.' });
  }
}


export async function getPostDocument(req: Request, res: Response) {
  const postId = typeof req.params.postId === 'string' ? req.params.postId : '';
  if (!Types.ObjectId.isValid(postId)) {
    return res.status(404).json({ message: 'Document not found.' });
  }

  try {
    const post = await Post.findById(postId).select(
      'courseUnit courseUnitKey documentStorageKey documentFileName'
    );
    if (!post || !post.documentStorageKey) {
      return res.status(404).json({ message: 'Document not found.' });
    }

    const ownedUnit = await getOwnedCourseUnit(req.user!.userId, post.courseUnit);
    if (!ownedUnit || normalizeCourseUnitKey(ownedUnit) !== post.courseUnitKey) {
      return res.status(404).json({ message: 'Document not found.' });
    }

    const { client, bucket } = getR2();
    const signedUrl = await getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: post.documentStorageKey,
        ResponseContentDisposition: `attachment; filename="${post.documentFileName.replace(/["\\r\\n]/g, '')}"`,
      }),
      { expiresIn: 300 }
    );

    return res.redirect(302, signedUrl);
  } catch (error) {
    console.error('[Posts] Document download URL failed:', error);
    return res.status(500).json({ message: 'Unable to open this document.' });
  }
}
