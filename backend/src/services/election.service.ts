import { notifyEligibleElectionStudents } from '../utils/election-notifications';
import mongoose, { Types, type ClientSession } from 'mongoose';
import { AcademicProfile } from '../models/AcademicProfile';
import { Election, ElectionPosition } from '../models/Election';
import { ElectionVoter } from '../models/ElectionVoter';
import { ElectionVote } from '../models/ElectionVote';
import { User } from '../models/User';
import { Notification } from '../models/Notification';

const REGISTRATION_HOURS = 48;
const VOTING_HOURS = 48;

export class ElectionServiceError extends Error {
  constructor(
    public code: string,
    message: string
  ) {
    super(message);
    this.name = 'ElectionServiceError';
  }
}

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
}

function requireObjectId(value: string, field: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(value)) {
    throw new ElectionServiceError('INVALID_ID', `Invalid ${field}.`);
  }
  return new Types.ObjectId(value);
}

function hoursFrom(date: Date, hours: number): Date {
  return new Date(date.getTime() + hours * 60 * 60 * 1000);
}

async function getEligibleProfile(
  userId: string,
  institutionKey: string,
  unitKey: string
) {
  const profile = await AcademicProfile.findOne({ user: userId });

  if (!profile) {
    throw new ElectionServiceError(
      'ACADEMIC_PROFILE_REQUIRED',
      'Complete your academic profile before participating.'
    );
  }

  const allUnits = [
    ...profile.mainUnits,
    ...profile.commonUnits,
    ...(profile.otherUnits || []),
  ];

  if (
    normalize(profile.institution) !== institutionKey ||
    !allUnits.some((unit) => normalize(unit) === unitKey)
  ) {
    throw new ElectionServiceError(
      'NOT_ELIGIBLE',
      'You do not belong to this institution and course unit.'
    );
  }

  const user = await User.findById(userId).select(
    'isVerified onboardingComplete'
  );

  if (!user?.isVerified || !user.onboardingComplete) {
    throw new ElectionServiceError(
      'ACCOUNT_NOT_READY',
      'Your verified, completed student account is required.'
    );
  }

  return profile;
}

async function getElection(
  electionId: string,
  session?: ClientSession
) {
  const id = requireObjectId(electionId, 'election ID');
  const query = Election.findById(id);
  if (session) query.session(session);
  const election = await query;

  if (!election) {
    throw new ElectionServiceError('ELECTION_NOT_FOUND', 'Election not found.');
  }

  return election;
}

/**
 * Starts a 48-hour aspirant registration period.
 * The initiator is automatically registered as the first candidate.
 */
export async function startElection(
  userId: string,
  institution: string,
  unit: string,
  position: ElectionPosition
) {
  if (
    !['class_representative', 'assistant_class_representative'].includes(position)
  ) {
    throw new ElectionServiceError(
      'INVALID_POSITION',
      'The selected leadership position is not supported.'
    );
  }

  const cleanInstitution = institution.trim();
  const cleanUnit = unit.trim();

  if (!cleanInstitution || !cleanUnit) {
    throw new ElectionServiceError(
      'INVALID_SCOPE',
      'Institution and course unit are required.'
    );
  }

  const institutionKey = normalize(cleanInstitution);
  const unitKey = normalize(cleanUnit);

  await getEligibleProfile(userId, institutionKey, unitKey);

  const activeElectionKey =
    `${institutionKey}|${unitKey}|${position}`;

  const existingLeader = await Election.findOne({
    institutionKey,
    unitKey,
    position,
    status: 'completed',
    winningCandidate: { $exists: true },
    leadershipEndedAt: { $exists: false },
  });

  if (existingLeader) {
    throw new ElectionServiceError(
      'LEADER_ALREADY_EXISTS',
      'This position already has an elected leader.'
    );
  }

  const now = new Date();

  try {
    const election = await Election.create({
      institution: cleanInstitution,
      institutionKey,
      unit: cleanUnit,
      unitKey,
      position,
      status: 'registration',
      createdBy: requireObjectId(userId, 'user ID'),
      candidates: [{
        user: requireObjectId(userId, 'user ID'),
        registeredAt: now,
      }],
      registrationStartedAt: now,
      registrationEndsAt: hoursFrom(now, REGISTRATION_HOURS),
      eligibleStudentCount: 0,
      studentVotesCount: 0,
      activeElectionKey,
    });

    try {
      const positionLabel =
        position === 'class_representative'
          ? 'Class Representative'
          : 'Assistant Class Representative';

      await notifyEligibleElectionStudents(
        election._id.toString(),
        'election_registration',
        `A 48-hour registration period has opened for ${positionLabel} in ${cleanUnit}. Register if you are interested.`,
        {
          senderId: userId,
          pushTitle: 'Leadership election registration',
        }
      );
    } catch (notificationError) {
      console.error('[Election] Registration announcement failed:', notificationError);
    }

    return election;
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    ) {
      throw new ElectionServiceError(
        'ACTIVE_ELECTION_EXISTS',
        'An election for this position and course unit is already active.'
      );
    }
    throw error;
  }
}

/** Registers an eligible student as an aspirant. */
export async function registerAspirant(
  electionId: string,
  userId: string
) {
  const election = await getElection(electionId);
  const now = new Date();

  if (
    election.status !== 'registration' ||
    now >= election.registrationEndsAt
  ) {
    throw new ElectionServiceError(
      'REGISTRATION_CLOSED',
      'Aspirant registration has closed.'
    );
  }

  await getEligibleProfile(
    userId,
    election.institutionKey,
    election.unitKey
  );

  const userObjectId = requireObjectId(userId, 'user ID');

  const alreadyRegistered = election.candidates.some(
    (candidate) => candidate.user.toString() === userId
  );

  if (alreadyRegistered) {
    throw new ElectionServiceError(
      'ALREADY_REGISTERED',
      'You are already registered as an aspirant.'
    );
  }

  const result = await Election.updateOne(
    {
      _id: election._id,
      status: 'registration',
      registrationEndsAt: { $gt: now },
      'candidates.user': { $ne: userObjectId },
    },
    {
      $push: {
        candidates: {
          user: userObjectId,
          registeredAt: now,
        },
      },
    }
  );

  if (result.modifiedCount !== 1) {
    throw new ElectionServiceError(
      'REGISTRATION_UNAVAILABLE',
      'Registration closed or your aspirant record already exists.'
    );
  }

  return getElection(electionId);
}

/** Records that an aspirant requested a campaign announcement. */
export async function requestCampaign(
  electionId: string,
  userId: string
) {
  const election = await getElection(electionId);
  const now = new Date();
  const userObjectId = requireObjectId(userId, 'user ID');

  if (
    election.status !== 'registration' ||
    now >= election.registrationEndsAt
  ) {
    throw new ElectionServiceError(
      'REGISTRATION_CLOSED',
      'Campaign requests are only available during registration.'
    );
  }

  const candidate = election.candidates.find(
    (item) => item.user.toString() === userId
  );

  if (!candidate) {
    throw new ElectionServiceError(
      'NOT_AN_ASPIRANT',
      'Only registered aspirants can request votes.'
    );
  }

  // Repeated requests are harmless and do not send another announcement.
  if (candidate.campaignRequestedAt) {
    return election;
  }

  const result = await Election.updateOne(
    {
      _id: election._id,
      status: 'registration',
      registrationEndsAt: { $gt: now },
      candidates: {
        $elemMatch: {
          user: userObjectId,
          campaignRequestedAt: { $exists: false },
        },
      },
    },
    {
      $set: {
        'candidates.$.campaignRequestedAt': now,
      },
    }
  );

  const updatedElection = await getElection(electionId);

  if (result.modifiedCount === 1) {
    try {
      const candidateUser = await User.findById(userObjectId)
        .select('displayName');

      const candidateName = candidateUser?.displayName || 'A student';
      const positionLabel =
        updatedElection.position === 'class_representative'
          ? 'Class Representative'
          : 'Assistant Class Representative';

      await notifyEligibleElectionStudents(
        electionId,
        'election_campaign',
        `${candidateName} is seeking support as a candidate for ${positionLabel} in ${updatedElection.unit}. Voting opens after registration closes.`,
        {
          senderId: userId,
          pushTitle: `${candidateName} is campaigning`,
          dedupeScope: `campaign:${userId}`,
        }
      );
    } catch (notificationError) {
      console.error('[Election] Campaign announcement failed:', notificationError);
    }
  }

  return updatedElection;
}

/** Withdraws an aspirant's campaign request during registration. */
export async function cancelCampaign(
  electionId: string,
  userId: string
) {
  const election = await getElection(electionId);
  const now = new Date();
  const userObjectId = requireObjectId(userId, 'user ID');

  if (
    election.status !== 'registration' ||
    now >= election.registrationEndsAt
  ) {
    throw new ElectionServiceError(
      'REGISTRATION_CLOSED',
      'Campaign requests can only be cancelled during registration.'
    );
  }

  const isCandidate = election.candidates.some(
    (candidate) => candidate.user.toString() === userId
  );

  if (!isCandidate) {
    throw new ElectionServiceError(
      'NOT_AN_ASPIRANT',
      'Only registered aspirants can cancel a campaign request.'
    );
  }

  await Election.updateOne(
    {
      _id: election._id,
      status: 'registration',
      registrationEndsAt: { $gt: now },
      candidates: {
        $elemMatch: {
          user: userObjectId,
          campaignRequestedAt: { $exists: true },
        },
      },
    },
    {
      $unset: {
        'candidates.$.campaignRequestedAt': 1,
      },
    }
  );

  // Remove only this aspirant's in-app campaign announcements.
  // Push alerts already delivered to devices cannot be recalled.
  await Notification.deleteMany({
    electionId: election._id,
    type: 'election_campaign',
    sender: userObjectId,
  });

  return getElection(electionId);
}

/**
 * Closes registration and snapshots eligible student accounts.
 * The deadline worker will call this when registration expires.
 */
export async function closeRegistrationAndOpenVoting(
  electionId: string,
  session?: ClientSession
) {
  const election = await getElection(electionId, session);
  const now = new Date();

  if (election.status !== 'registration') return election;

  if (now < election.registrationEndsAt) {
    throw new ElectionServiceError(
      'REGISTRATION_STILL_OPEN',
      'The registration deadline has not been reached.'
    );
  }

  const profilesQuery = AcademicProfile.find({
    institution: new RegExp(
      `^${election.institution.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
      'i'
    ),
  }).select('user institution mainUnits commonUnits otherUnits');
  if (session) profilesQuery.session(session);
  const profiles = await profilesQuery;

  const eligibleIds = profiles
    .filter((profile) => {
      const units = [
        ...profile.mainUnits,
        ...profile.commonUnits,
        ...(profile.otherUnits || []),
      ];

      return (
        normalize(profile.institution) === election.institutionKey &&
        units.some((unit) => normalize(unit) === election.unitKey)
      );
    })
    .map((profile) => profile.user);

  const eligibleUsersQuery = User.find({
    _id: { $in: eligibleIds },
    isVerified: true,
    onboardingComplete: true,
  }).select('_id');
  if (session) eligibleUsersQuery.session(session);
  const eligibleUsers = await eligibleUsersQuery;

  const voterIds = eligibleUsers.map((user) => user._id);

  if (voterIds.length === 0) {
    return (
      await Election.findOneAndUpdate(
        {
          _id: election._id,
          status: 'registration',
          registrationEndsAt: { $lte: now },
        },
        {
          $set: {
            status: 'no_winner',
            completedAt: now,
            adminReviewReason: undefined,
          },
          $unset: {
            activeElectionKey: 1,
          },
        },
        { new: true, ...(session ? { session } : {}) }
      )
    ) || getElection(electionId, session);
  }

  // Upsert makes retrying this transition safe.
  await ElectionVoter.bulkWrite(
    voterIds.map((user) => ({
      updateOne: {
        filter: { election: election._id, user },
        update: { $setOnInsert: { election: election._id, user } },
        upsert: true,
      },
    })),
    session ? { session } : undefined
  );

  const updated = await Election.findOneAndUpdate(
    {
      _id: election._id,
      status: 'registration',
      registrationEndsAt: { $lte: now },
    },
    {
      $set: {
        status: 'voting',
        votingStartedAt: now,
        votingEndsAt: hoursFrom(now, VOTING_HOURS),
        eligibleStudentCount: voterIds.length,
      },
    },
    { new: true, ...(session ? { session } : {}) }
  );

  return updated || getElection(electionId, session);
}

/** Records one student ballot for an eligible voter. */
export async function castStudentVote(
  electionId: string,
  voterId: string,
  candidateId: string
) {
  const electionObjectId = requireObjectId(electionId, 'election ID');
  const voterObjectId = requireObjectId(voterId, 'voter ID');
  const candidateObjectId = requireObjectId(candidateId, 'candidate ID');

  if (voterObjectId.equals(candidateObjectId)) {
    throw new ElectionServiceError(
      'SELF_VOTING_NOT_ALLOWED',
      'You cannot vote for yourself.'
    );
  }

  const session = await mongoose.startSession();

  try {
    let response: {
      success: boolean;
      message: string;
    } | null = null;

    await session.withTransaction(async () => {
      const now = new Date();

      // This conditional write serializes ballot submission against
      // the worker that closes the voting phase.
      const election = await Election.findOneAndUpdate(
        {
          _id: electionObjectId,
          status: 'voting',
          votingEndsAt: { $gt: now },
        },
        {
          $inc: { studentVotesCount: 1 },
        },
        {
          new: true,
          session,
        }
      );

      if (!election) {
        throw new ElectionServiceError(
          'VOTING_CLOSED',
          'Student voting is not currently open.'
        );
      }

      const candidateIsRegistered = election.candidates.some(
        (candidate) => candidate.user.equals(candidateObjectId)
      );

      if (!candidateIsRegistered) {
        throw new ElectionServiceError(
          'INVALID_CANDIDATE',
          'The selected candidate is not registered in this election.'
        );
      }

      const voterRecord = await ElectionVoter.findOne({
        election: electionObjectId,
        user: voterObjectId,
      }).session(session);

      if (!voterRecord) {
        throw new ElectionServiceError(
          'NOT_ELIGIBLE_TO_VOTE',
          'Your account is not on this election’s eligible voter register.'
        );
      }

      const voterUpdate = await ElectionVoter.updateOne(
        {
          _id: voterRecord._id,
          votedAt: { $exists: false },
        },
        {
          $set: { votedAt: now },
        },
        { session }
      );

      if (voterUpdate.modifiedCount !== 1) {
        throw new ElectionServiceError(
          'ALREADY_VOTED',
          'You have already voted in this election.'
        );
      }

      await ElectionVote.create(
        [{
          election: electionObjectId,
          voter: voterObjectId,
          candidate: candidateObjectId,
        }],
        { session }
      );

      response = {
        success: true,
        message: 'Your vote has been recorded.',
      };
    });

    if (!response) {
      throw new Error('The voting transaction did not complete.');
    }

    return response;
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    ) {
      throw new ElectionServiceError(
        'ALREADY_VOTED',
        'You have already voted in this election.'
      );
    }

    throw error;
  } finally {
    await session.endSession();
  }
}

/**
 * Finalizes an expired election using valid student ballots only.
 * A candidate must receive at least 51% of all valid votes cast.
 * Elections without a qualifying candidate release the position for a fresh election.
 */
export async function finalizeStudentElection(
  electionId: string,
  session?: ClientSession
) {
  const election = await getElection(electionId, session);
  const now = new Date();

  if (
    !['voting', 'lecturer_pending', 'admin_review'].includes(election.status) ||
    !election.votingStartedAt ||
    !election.votingEndsAt ||
    now < election.votingEndsAt
  ) {
    return election;
  }

  // Voting is closed, so this aggregation is the complete valid ballot count.
  const resultsQuery = ElectionVote.aggregate([
    { $match: { election: election._id } },
    {
      $group: {
        _id: '$candidate',
        votes: { $sum: 1 },
      },
    },
    { $sort: { votes: -1, _id: 1 } },
  ]);
  if (session) resultsQuery.session(session);
  const results = await resultsQuery;

  const totalValidVotes = results.reduce(
    (total, result) => total + result.votes,
    0
  );
  const leadingCandidate = results[0];

  const hasWinner = Boolean(
    leadingCandidate &&
    totalValidVotes > 0 &&
    leadingCandidate.votes * 100 >= totalValidVotes * 51
  );

  const update: any = {
    $set: {
      status: hasWinner ? 'completed' : 'no_winner',
      completedAt: now,
    },
    $unset: {
      activeElectionKey: 1,
      lecturerDeadlineAt: 1,
      lecturerApproval: 1,
      adminReviewReason: 1,
    },
  };

  if (hasWinner) {
    update.$set.winningCandidate = leadingCandidate._id;
  } else {
    update.$unset.winningCandidate = 1;
  }

  // Conditional transition makes repeated worker runs safe.
  const updated = await Election.findOneAndUpdate(
    {
      _id: election._id,
      status: election.status,
      votingStartedAt: { $exists: true },
      votingEndsAt: { $lte: now },
    },
    update,
    { new: true, ...(session ? { session } : {}) }
  );

  return updated || getElection(electionId, session);
}
