import assert from 'node:assert/strict';
import test from 'node:test';
import * as R2 from '../../src/config/r2';
import { Message } from '../../src/models/Message';
import { Conversation } from '../../src/models/Conversation';
import { MessageAttachmentUpload } from '../../src/models/MessageAttachmentUpload';
import {
  sendMessage,
  uploadAttachment,
  getMessageAttachment,
} from '../../src/controllers/message.controller';

const userId = '111111111111111111111111';
const otherUserId = '222222222222222222222222';
const conversationId = '333333333333333333333333';
const messageId = '444444444444444444444444';
const validUuid = '12345678-1234-1234-1234-123456789abc';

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
  result.send = (body: unknown) => {
    result.body = body;
    return result;
  };
  result.setHeader = () => result;
  return result;
}

test('sendMessage rejects an attachment key owned by another user', async (t) => {
  let claimAttempted = false;

  t.mock.method(Conversation as any, 'findOne', async () => ({
    participants: [userId, otherUserId],
    isGroup: false,
    save: async () => {},
  }));

  t.mock.method(Message as any, 'findOne', async () => null);

  t.mock.method(MessageAttachmentUpload as any, 'findOneAndUpdate', async () => {
    claimAttempted = true;
    return null;
  });

  const req: any = {
    user: { userId },
    body: {
      conversationId,
      attachmentUrl: `message-attachments/${otherUserId}/${validUuid}`,
    },
  };
  const res = responseMock();

  await sendMessage(req, res as any);

  assert.equal(res.statusCode, 400);
  assert.equal(claimAttempted, false);
  assert.equal(res.body.message, 'Invalid attachment reference');
});

test('sendMessage rejects an upload that is not registered for the sender and conversation', async (t) => {
  let claimFilter: any;

  t.mock.method(Conversation as any, 'findOne', async () => ({
    participants: [userId, otherUserId],
    isGroup: false,
    save: async () => {},
  }));

  t.mock.method(Message as any, 'findOne', async () => null);

  t.mock.method(MessageAttachmentUpload as any, 'findOneAndUpdate', async (filter: any) => {
    claimFilter = filter;
    return null;
  });

  const storageKey = `message-attachments/${userId}/${validUuid}`;
  const req: any = {
    user: { userId },
    body: { conversationId, attachmentUrl: storageKey },
  };
  const res = responseMock();

  await sendMessage(req, res as any);

  assert.equal(res.statusCode, 400);
  assert.deepEqual(claimFilter.owner, userId);
  assert.deepEqual(claimFilter.conversation, conversationId);
  assert.equal(claimFilter.storageKey, storageKey);
  assert.equal(claimFilter.claimedAt, null);
  assert.ok(claimFilter.expiresAt.$gt instanceof Date);
});

test('uploadAttachment rejects a non-member before contacting R2', async (t) => {
  let r2Requested = false;

  t.mock.method(Conversation as any, 'exists', async () => null);
  t.mock.method(R2 as any, 'getR2', () => {
    r2Requested = true;
    throw new Error('R2 must not be reached');
  });

  const req: any = {
    user: { userId },
    body: { conversationId },
    file: {
      buffer: Buffer.from('not-used'),
      size: 8,
      originalname: 'test.txt',
      mimetype: 'text/plain',
    },
  };
  const res = responseMock();

  await uploadAttachment(req, res as any);

  assert.equal(res.statusCode, 404);
  assert.equal(r2Requested, false);
});

test('getMessageAttachment denies a user who is not a conversation participant', async (t) => {
  let conversationFilter: any;

  t.mock.method(Message as any, 'findOne', () => ({
    select: async () => ({
      conversation: conversationId,
      sender: otherUserId,
      attachmentUrl: `message-attachments/${otherUserId}/${validUuid}`,
      attachmentName: 'private.pdf',
      attachmentMimeType: 'application/pdf',
    }),
  }));

  t.mock.method(Conversation as any, 'exists', async (filter: any) => {
    conversationFilter = filter;
    return null;
  });

  t.mock.method(R2 as any, 'getR2', () => {
    throw new Error('R2 must not be reached');
  });

  const req: any = {
    user: { userId },
    params: { messageId },
  };
  const res = responseMock();

  await getMessageAttachment(req, res as any);

  assert.equal(res.statusCode, 403);
  assert.deepEqual(conversationFilter.participants, userId);
});
