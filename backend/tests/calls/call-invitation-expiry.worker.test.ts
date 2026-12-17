import assert from 'node:assert/strict';
import test from 'node:test';

import { CallInvitation } from '../../src/models/CallInvitation';
import {
  runCallInvitationExpirySweep,
} from '../../src/workers/call-invitation-expiry.worker';

test('expiry sweep expires only overdue ringing invitations and releases the pair lock', async (t) => {
  let inspectedFilter: any;
  let inspectedUpdate: any;

  t.mock.method(
    CallInvitation as any,
    'updateMany',
    async (filter: any, update: any) => {
      inspectedFilter = filter;
      inspectedUpdate = update;
      return { modifiedCount: 2 };
    }
  );

  await runCallInvitationExpirySweep();

  assert.equal(inspectedFilter.status, 'ringing');
  assert.ok(inspectedFilter.expiresAt.$lte instanceof Date);

  assert.equal(inspectedUpdate.$set.status, 'expired');
  assert.ok(inspectedUpdate.$set.endedAt instanceof Date);
  assert.deepEqual(inspectedUpdate.$unset, {
    activePairKey: 1,
  });
});

test('expiry sweep recovers after a database error', async (t) => {
  let attempts = 0;

  t.mock.method(console, 'error', () => {});

  t.mock.method(
    CallInvitation as any,
    'updateMany',
    async () => {
      attempts += 1;

      if (attempts === 1) {
        throw new Error('Temporary database failure');
      }

      return { modifiedCount: 0 };
    }
  );

  await assert.doesNotReject(runCallInvitationExpirySweep());
  await assert.doesNotReject(runCallInvitationExpirySweep());

  assert.equal(attempts, 2);
});
