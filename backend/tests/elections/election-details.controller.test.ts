import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response } from 'express';

import { getElectionDetails } from '../../src/controllers/election.controller';
import { AcademicProfile } from '../../src/models/AcademicProfile';
import { Election } from '../../src/models/Election';
import { ElectionVote } from '../../src/models/ElectionVote';
import { ElectionVoter } from '../../src/models/ElectionVoter';

const USER_ID = '507f1f77bcf86cd799439011';
const ELECTION_ID = '507f1f77bcf86cd799439012';

function createHarness() {
  const state = {
    statusCode: 200,
    body: undefined as any,
  };

  const req = {
    user: { userId: USER_ID },
    params: { electionId: ELECTION_ID },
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

function mockElectionDetails(t: any, voterRecord: unknown) {
  const election = {
    _id: ELECTION_ID,
    institutionKey: 'example university',
    unitKey: 'computer science',
    status: 'voting',
    candidates: [],
  };

  const electionQuery = {
    populate() {
      return this;
    },
    lean: async () => election,
  };

  const voterQuery = {
    select() {
      return this;
    },
    lean: async () => voterRecord,
  };

  t.mock.method(Election as any, 'findById', () => electionQuery);

  t.mock.method(AcademicProfile as any, 'findOne', async () => ({
    institution: 'Example University',
    mainUnits: ['Computer Science'],
    commonUnits: [],
    otherUnits: [],
  }));

  t.mock.method(ElectionVoter as any, 'findOne', (filter: any) => {
    assert.equal(String(filter.election), ELECTION_ID);
    assert.equal(filter.user, USER_ID);
    return voterQuery;
  });

  t.mock.method(ElectionVote as any, 'aggregate', async () => []);
}

test('eligible student who has not voted receives eligible status', async (t) => {
  mockElectionDetails(t, { votedAt: undefined });

  const h = createHarness();

  await getElectionDetails(h.req, h.res);

  assert.equal(h.state.statusCode, 200);
  assert.equal(h.state.body.isEligibleVoter, true);
  assert.equal(h.state.body.hasVoted, false);
  assert.deepEqual(h.state.body.candidateVotes, []);
});

test('eligible student who has voted receives both status flags', async (t) => {
  mockElectionDetails(t, { votedAt: new Date('2026-12-11T08:00:00.000Z') });

  const h = createHarness();

  await getElectionDetails(h.req, h.res);

  assert.equal(h.state.statusCode, 200);
  assert.equal(h.state.body.isEligibleVoter, true);
  assert.equal(h.state.body.hasVoted, true);
});

test('student without a voter registry record is not eligible', async (t) => {
  mockElectionDetails(t, null);

  const h = createHarness();

  await getElectionDetails(h.req, h.res);

  assert.equal(h.state.statusCode, 200);
  assert.equal(h.state.body.isEligibleVoter, false);
  assert.equal(h.state.body.hasVoted, false);
});
