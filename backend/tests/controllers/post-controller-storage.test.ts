import assert from 'node:assert/strict';
import test from 'node:test';
import { Types } from 'mongoose';

import { AcademicProfile } from '../../src/models/AcademicProfile';
import { Post } from '../../src/models/Post';
import { PostDocumentUpload } from '../../src/models/PostDocumentUpload';
import { cloudinary } from '../../src/config/cloudinary';
import {
  createPost,
  updatePost,
} from '../../src/controllers/post.controller';

const userId = '111111111111111111111111';
const uploadId = '222222222222222222222222';
const postId = '333333333333333333333333';

function responseMock() {
  const result: any = { statusCode: 200, body: undefined };

  result.status = (code: number) => {
    result.statusCode = code;
    return result;
  };

  result.json = (body: unknown) => {
    result.body = body;
    return result;
  };

  return result;
}

function profileLookup() {
  return {
    select: async () => ({
      mainUnits: ['Mathematics'],
      commonUnits: [],
      otherUnits: [],
    }),
  };
}

test('createPost publishes a verified staged document using server-owned metadata', async (t) => {
  let createPayload: any;
  let claimFilter: any;

  const stagedUpload = {
    _id: new Types.ObjectId(uploadId),
    storageKey: `posts/documents/${userId}/verified-file`,
    fileName: 'verified-notes.pdf',
  };

  t.mock.method(AcademicProfile as any, 'findOne', () => profileLookup());

  t.mock.method(PostDocumentUpload as any, 'findOneAndUpdate', async (filter: any) => {
    claimFilter = filter;
    return stagedUpload;
  });

  t.mock.method(Post as any, 'create', async (payload: any) => {
    createPayload = payload;

    const post: any = {
      ...payload,
      _id: new Types.ObjectId(postId),
      createdAt: new Date(),
      updatedAt: new Date(),
      populate: async () => {
        post.author = {
          _id: new Types.ObjectId(userId),
          displayName: 'Test Student',
          username: 'student',
        };
        return post;
      },
    };

    return post;
  });

  const req: any = {
    user: { userId },
    body: {
      courseUnit: 'Mathematics',
      text: 'My verified notes',
      documentUploadId: uploadId,
    },
    files: {},
  };

  const res = responseMock();

  await createPost(req, res as any);

  assert.equal(res.statusCode, 201);
  assert.equal(createPayload.documentStorageKey, stagedUpload.storageKey);
  assert.equal(createPayload.documentFileName, stagedUpload.fileName);
  assert.equal(createPayload.documentExtension, 'pdf');
  assert.equal(createPayload.documentUrl, '');
  assert.equal(createPayload.documentPublicId, '');
  assert.equal(claimFilter.uploadedBy, userId);
  assert.equal(claimFilter.status, 'ready');
  assert.ok(claimFilter.expiresAt.$gt instanceof Date);
  assert.equal(res.body.post.documentFileName, 'verified-notes.pdf');
});

test('createPost restores a consumed staged document when post creation fails', async (t) => {
  let restoreFilter: any;
  let restoreUpdate: any;

  const stagedUpload = {
    _id: new Types.ObjectId(uploadId),
    storageKey: `posts/documents/${userId}/verified-file`,
    fileName: 'verified-notes.pdf',
  };

  t.mock.method(AcademicProfile as any, 'findOne', () => profileLookup());

  t.mock.method(PostDocumentUpload as any, 'findOneAndUpdate', async () => stagedUpload);

  t.mock.method(Post as any, 'create', async () => {
    throw new Error('Simulated database creation failure');
  });

  t.mock.method(PostDocumentUpload as any, 'updateOne', async (filter: any, update: any) => {
    restoreFilter = filter;
    restoreUpdate = update;
    return { modifiedCount: 1 };
  });

  const req: any = {
    user: { userId },
    body: {
      courseUnit: 'Mathematics',
      text: 'My notes',
      documentUploadId: uploadId,
    },
    files: {},
  };

  const res = responseMock();

  await createPost(req, res as any);

  assert.equal(res.statusCode, 500);
  assert.equal(restoreFilter._id, stagedUpload._id);
  assert.equal(restoreFilter.status, 'consumed');
  assert.equal(restoreUpdate.$set.status, 'ready');
  assert.ok(restoreUpdate.$set.expiresAt instanceof Date);
  assert.ok(restoreUpdate.$set.expiresAt.getTime() > Date.now());
});

test('updatePost cleans new media after save failure without deleting previous attachments', async (t) => {
  const destroyed: Array<{ publicId: string; options: any }> = [];

  const existingPost: any = {
    _id: new Types.ObjectId(postId),
    author: new Types.ObjectId(userId),
    courseUnit: 'Mathematics',
    text: 'Old text',
    backgroundStyle: '',
    mediaUrl: 'https://old.example/media.jpg',
    mediaPublicId: 'old-media',
    mediaResourceType: 'image',
    documentUrl: '',
    documentStorageKey: 'old-document-key',
    documentPublicId: '',
    documentFileName: 'old-notes.pdf',
    documentExtension: 'pdf',
    save: async () => {
      throw new Error('Simulated database save failure');
    },
    populate: async () => existingPost,
  };

  t.mock.method(Post as any, 'findOne', async () => existingPost);

  t.mock.method(cloudinary.uploader as any, 'upload_stream', (options: any, callback: any) => ({
    end: () => callback(null, {
      secure_url: 'https://new.example/media.jpg',
      public_id: 'new-media',
      resource_type: 'image',
    }),
  }));

  t.mock.method(cloudinary.uploader as any, 'destroy', async (publicId: string, options: any) => {
    destroyed.push({ publicId, options });
    return { result: 'ok' };
  });

  const req: any = {
    user: { userId },
    params: { postId },
    body: {
      text: 'Updated text',
    },
    files: {
      media: [{
        buffer: Buffer.from('test-image'),
        originalname: 'new-image.jpg',
        mimetype: 'image/jpeg',
        size: 10,
      }],
    },
  };

  const res = responseMock();

  await updatePost(req, res as any);

  assert.equal(res.statusCode, 500);
  assert.equal(destroyed.length, 1);
  assert.equal(destroyed[0].publicId, 'new-media');
  assert.equal(destroyed[0].options.resource_type, 'image');
  assert.equal(
    destroyed.some((item) => item.publicId === 'old-media'),
    false,
    'the previous media must not be deleted after a failed save'
  );
});
