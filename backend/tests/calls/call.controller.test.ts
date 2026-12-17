import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response } from 'express';

import {
  acceptCallInvitation,
  createCallAccessToken,
  createCallInvitation,
  declineCallInvitation,
  endCall,
} from '../../src/controllers/call.controller';
import { CallInvitation } from '../../src/models/CallInvitation';
import { Notification } from '../../src/models/Notification';
import { User } from '../../src/models/User';

const USER_ID = '507f1f77bcf86cd799439011';
const OTHER_USER_ID = '507f191e810c19729de860ea';
const CALL_ID = '507f1f77bcf86cd799439012';

function createHarness(
  params: Record<string, string> = {},
  body: Record<string, unknown> = {}
) {
  const state = {
    statusCode: 200,
    body: undefined as any,
  };

  const req = {
    user: { userId: USER_ID },
    params: { callId: CALL_ID, ...params },
    body,
  } as unknown as Request;

  const res = {
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      state.body = payload;
      return this;
    },
  } as unknown as Response;

  return { req, res, state };
}

test('accept rejects a caller who is not the invitation recipient', async (t) => {
  let inspectedFilter: any;

  t.mock.method(CallInvitation as any, 'findOne', async (filter: any) => {
    inspectedFilter = filter;
    return null;
  });

  const h = createHarness();

  await acceptCallInvitation(h.req, h.res);

  assert.equal(h.state.statusCode, 409);
  assert.equal(inspectedFilter.recipient, USER_ID);
  assert.equal(inspectedFilter.status, 'ringing');
  assert.ok(inspectedFilter.expiresAt.$gt instanceof Date);
  assert.deepEqual(inspectedFilter.participants.$elemMatch, {
    user: USER_ID,
    status: 'invited',
  });
});

test('access token is refused when the requester is not an accepted participant', async (t) => {
  let inspectedFilter: any;

  t.mock.method(CallInvitation as any, 'findOne', async (filter: any) => {
    inspectedFilter = filter;
    return null;
  });

  const h = createHarness();

  await createCallAccessToken(h.req, h.res);

  assert.equal(h.state.statusCode, 403);
  assert.equal(inspectedFilter._id, CALL_ID);
  assert.equal(inspectedFilter.status, 'active');
  assert.equal(inspectedFilter['participants.user'], USER_ID);
  assert.deepEqual(inspectedFilter.participants.$elemMatch, {
    user: USER_ID,
    status: 'accepted',
  });
  assert.equal('token' in h.state.body, false);
});

test('an unrelated user cannot end a call', async (t) => {
  let inspectedFilter: any;

  t.mock.method(CallInvitation as any, 'findOneAndUpdate', async (filter: any) => {
    inspectedFilter = filter;
    return null;
  });

  const h = createHarness();

  await endCall(h.req, h.res);

  assert.equal(h.state.statusCode, 404);
  assert.equal(inspectedFilter._id, CALL_ID);
  assert.deepEqual(inspectedFilter.status.$in, ['ringing', 'active']);
  assert.equal(inspectedFilter.$or[0].caller, USER_ID);
  assert.deepEqual(inspectedFilter.$or[1].participants.$elemMatch, {
    user: USER_ID,
    status: 'accepted',
  });
});

test('malformed call IDs are rejected before database access', async (t) => {
  let databaseCalled = false;

  t.mock.method(CallInvitation as any, 'findOne', async () => {
    databaseCalled = true;
    return null;
  });

  const h = createHarness({ callId: 'not-a-valid-object-id' });

  await createCallAccessToken(h.req, h.res);

  assert.equal(h.state.statusCode, 400);
  assert.equal(databaseCalled, false);
});


test('decline rejects expired invitations at the database query', async (t) => {
  let inspectedFilter: any;

  t.mock.method(CallInvitation as any, 'findOneAndUpdate', async (filter: any) => {
    inspectedFilter = filter;
    return null;
  });

  const h = createHarness();

  await declineCallInvitation(h.req, h.res);

  assert.equal(h.state.statusCode, 409);
  assert.equal(inspectedFilter.recipient, USER_ID);
  assert.equal(inspectedFilter.status, 'ringing');
  assert.ok(inspectedFilter.expiresAt.$gt instanceof Date);
  assert.deepEqual(inspectedFilter.participants.$elemMatch, {
    user: USER_ID,
    status: 'invited',
  });
  assert.equal(inspectedFilter._id, CALL_ID);
});

test('invalid call type is rejected before database access', async (t) => {
  let databaseCalled = false;

  t.mock.method(User as any, 'findById', () => {
    databaseCalled = true;
    throw new Error('Database should not be reached');
  });

  const h = createHarness({}, {
    recipientId: OTHER_USER_ID,
    callType: 'screen-share',
  });

  await createCallInvitation(h.req, h.res);

  assert.equal(h.state.statusCode, 400);
  assert.equal(databaseCalled, false);
});

test('duplicate-key race while creating a call returns conflict', async (t) => {
  t.mock.method(User as any, 'findById', () => ({
    select: async () => ({ displayName: 'Test Student' }),
  }));

  t.mock.method(CallInvitation as any, 'findOne', async () => null);

  t.mock.method(CallInvitation as any, 'create', async () => {
    const error: any = new Error('Duplicate active pair');
    error.code = 11000;
    throw error;
  });

  const h = createHarness({}, {
    recipientId: OTHER_USER_ID,
    callType: 'audio',
  });

  await createCallInvitation(h.req, h.res);

  assert.equal(h.state.statusCode, 409);
  assert.match(h.state.body.message, /already an active or ringing call/i);
});

test('accepted participant receives a signed LiveKit token', async (t) => {
  const previous = {
    url: process.env.LIVEKIT_URL,
    key: process.env.LIVEKIT_API_KEY,
    secret: process.env.LIVEKIT_API_SECRET,
  };

  process.env.LIVEKIT_URL = 'wss://example.livekit.cloud';
  process.env.LIVEKIT_API_KEY = 'test-api-key';
  process.env.LIVEKIT_API_SECRET = 'test-api-secret-for-unit-testing';

  t.after(() => {
    if (previous.url === undefined) delete process.env.LIVEKIT_URL;
    else process.env.LIVEKIT_URL = previous.url;

    if (previous.key === undefined) delete process.env.LIVEKIT_API_KEY;
    else process.env.LIVEKIT_API_KEY = previous.key;

    if (previous.secret === undefined) delete process.env.LIVEKIT_API_SECRET;
    else process.env.LIVEKIT_API_SECRET = previous.secret;
  });

  t.mock.method(CallInvitation as any, 'findOne', async () => ({
    roomName: 'sc-test-room',
    callType: 'audio',
  }));

  t.mock.method(User as any, 'findById', () => ({
    select: async () => ({ displayName: 'Test Student' }),
  }));

  const h = createHarness();

  await createCallAccessToken(h.req, h.res);

  assert.equal(h.state.statusCode, 200);
  assert.equal(h.state.body.serverUrl, 'wss://example.livekit.cloud');
  assert.equal(h.state.body.callType, 'audio');
  assert.equal(typeof h.state.body.token, 'string');
  assert.equal(h.state.body.token.split('.').length, 3);
  assert.ok(h.state.body.expiresIn);
});

test('missing LiveKit configuration returns a safe service error', async (t) => {
  const previous = {
    url: process.env.LIVEKIT_URL,
    key: process.env.LIVEKIT_API_KEY,
    secret: process.env.LIVEKIT_API_SECRET,
  };

  delete process.env.LIVEKIT_URL;
  delete process.env.LIVEKIT_API_KEY;
  delete process.env.LIVEKIT_API_SECRET;

  t.after(() => {
    if (previous.url !== undefined) process.env.LIVEKIT_URL = previous.url;
    if (previous.key !== undefined) process.env.LIVEKIT_API_KEY = previous.key;
    if (previous.secret !== undefined) process.env.LIVEKIT_API_SECRET = previous.secret;
  });

  t.mock.method(CallInvitation as any, 'findOne', async () => ({
    roomName: 'sc-test-room',
    callType: 'video',
  }));

  const h = createHarness();

  await createCallAccessToken(h.req, h.res);

  assert.equal(h.state.statusCode, 503);
  assert.equal(h.state.body.code, 'CALLING_NOT_CONFIGURED');
  assert.equal('token' in h.state.body, false);
});
