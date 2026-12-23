import { AcademicCalendar } from '../models/AcademicCalendar';
import { Request, Response } from 'express';
import { AcademicProfile } from '../models/AcademicProfile';
import { Election, ElectionPosition } from '../models/Election';
import { ElectionVote } from '../models/ElectionVote';
import { ElectionVoter } from '../models/ElectionVoter';
import {
  ElectionServiceError,
  startElection,
  registerAspirant,
  requestCampaign,
  cancelCampaign,
  castStudentVote,
} from '../services/election.service';

function getElectionId(req: Request): string {
  const value = req.params.electionId;
  return Array.isArray(value) ? (value[0] || '') : (value || '');
}

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
}

function serviceError(res: Response, error: unknown) {
  if (error instanceof ElectionServiceError) {
    const status =
      error.code === 'ELECTION_NOT_FOUND' ? 404 :
      error.code === 'NOT_ELIGIBLE' ||
      error.code === 'NOT_ELIGIBLE_TO_VOTE' ||
      error.code === 'ACCOUNT_NOT_READY' ? 403 :
      error.code === 'INVALID_ID' ||
      error.code === 'INVALID_POSITION' ||
      error.code === 'INVALID_SCOPE' ? 400 :
      error.code === 'ACTIVE_ELECTION_EXISTS' ||
      error.code === 'LEADER_ALREADY_EXISTS' ||
      error.code === 'ALREADY_REGISTERED' ||
      error.code === 'ALREADY_VOTED' ? 409 : 400;

    return res.status(status).json({
      message: error.message,
      code: error.code,
    });
  }

  console.error('[Election] Request failed:', error);
  return res.status(500).json({
    message: 'The election request could not be completed.',
  });
}

async function requireElectionMember(
  userId: string,
  institutionKey: string,
  unitKey: string
): Promise<boolean> {
  const profile = await AcademicProfile.findOne({ user: userId });
  if (!profile || normalize(profile.institution) !== institutionKey) {
    return false;
  }

  const units = [
    ...profile.mainUnits,
    ...profile.commonUnits,
    ...(profile.otherUnits || []),
  ];

  return units.some((unit) => normalize(unit) === unitKey);
}

/** True while the student's academic calendar says the semester has ended. */
async function isOnSemesterHoliday(userId: string): Promise<boolean> {
  const calendar: any = await (AcademicCalendar as any)
    .findOne({ user: userId })
    .select('semesterStatus')
    .lean();
  return calendar?.semesterStatus === 'holiday';
}

/** Returns the signed-in student's units and elections within those units. */
export async function getMyElectionContext(req: Request, res: Response) {
  try {
    const profile = await AcademicProfile.findOne({
      user: req.user?.userId,
    });

    if (!profile) {
      return res.status(404).json({
        message: 'Complete your academic profile first.',
      });
    }

    const units = Array.from(new Set([
      ...profile.mainUnits,
      ...profile.commonUnits,
      ...(profile.otherUnits || []),
    ].map((unit) => unit.trim()).filter(Boolean)));

    const institutionKey = normalize(profile.institution);
    const unitKeys = units.map(normalize);

    const elections = await Election.find({
      institutionKey,
      unitKey: { $in: unitKeys },
    })
      .populate('candidates.user', 'displayName username avatarUrl')
      .populate('winningCandidate', 'displayName username avatarUrl')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    const onHoliday = await isOnSemesterHoliday(req.user!.userId);

    return res.status(200).json({
      institution: profile.institution,
      units,
      elections,
      onHoliday,
    });
  } catch (error) {
    return serviceError(res, error);
  }
}

/** Returns details only to a student belonging to this election's unit. */
export async function getElectionDetails(req: Request, res: Response) {
  try {
    const election = await Election.findById(req.params.electionId)
      .populate('candidates.user', 'displayName username avatarUrl')
      .populate('winningCandidate', 'displayName username avatarUrl')
      .lean();

    if (!election) {
      return res.status(404).json({ message: 'Election not found.' });
    }

    const isMember = await requireElectionMember(
      req.user!.userId,
      election.institutionKey,
      election.unitKey
    );

    if (!isMember) {
      return res.status(403).json({
        message: 'You do not belong to this institution and course unit.',
      });
    }

    const voterRecord = await ElectionVoter.findOne({
      election: election._id,
      user: req.user!.userId,
    })
      .select('votedAt')
      .lean();

    const totals = election.status === 'registration'
      ? []
      : await ElectionVote.aggregate([
          { $match: { election: election._id } },
          { $group: { _id: '$candidate', votes: { $sum: 1 } } },
        ]);

    return res.status(200).json({
      election,
      candidateVotes: totals,
      isEligibleVoter: Boolean(voterRecord),
      hasVoted: Boolean(voterRecord?.votedAt),
    });
  } catch (error) {
    return serviceError(res, error);
  }
}

/** Starts a 48-hour registration period for a supported leadership position. */
export async function createElection(req: Request, res: Response) {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const institution = typeof body.institution === 'string' ? body.institution : '';
  const unit = typeof body.unit === 'string' ? body.unit : '';
  const position = body.position;

  if (
    !['class_representative', 'assistant_class_representative'].includes(position)
  ) {
    return res.status(400).json({ message: 'Choose a supported leadership position.' });
  }

  try {
    if (await isOnSemesterHoliday(req.user!.userId)) {
      return res.status(403).json({
        message: 'Leadership opens when your next semester begins.',
        code: 'SEMESTER_HOLIDAY',
      });
    }

    const election = await startElection(
      req.user!.userId,
      institution,
      unit,
      position as ElectionPosition
    );

    return res.status(201).json({ election });
  } catch (error) {
    return serviceError(res, error);
  }
}

export async function registerForElection(req: Request, res: Response) {
  try {
    if (await isOnSemesterHoliday(req.user!.userId)) {
      return res.status(403).json({
        message: 'Leadership opens when your next semester begins.',
        code: 'SEMESTER_HOLIDAY',
      });
    }

    const election = await registerAspirant(
      getElectionId(req),
      req.user!.userId
    );

    return res.status(200).json({ election });
  } catch (error) {
    return serviceError(res, error);
  }
}

export async function requestElectionCampaign(req: Request, res: Response) {
  try {
    const election = await requestCampaign(
      getElectionId(req),
      req.user!.userId
    );

    return res.status(200).json({ election });
  } catch (error) {
    return serviceError(res, error);
  }
}

export async function cancelElectionCampaign(req: Request, res: Response) {
  try {
    const election = await cancelCampaign(
      getElectionId(req),
      req.user!.userId
    );

    return res.status(200).json({ election });
  } catch (error) {
    return serviceError(res, error);
  }
}

export async function voteInElection(req: Request, res: Response) {
  const candidateId = req.body?.candidateId;

  if (typeof candidateId !== 'string' || !candidateId.trim()) {
    return res.status(400).json({ message: 'Choose a candidate.' });
  }

  try {
    const result = await castStudentVote(
      getElectionId(req),
      req.user!.userId,
      candidateId
    );

    return res.status(200).json(result);
  } catch (error) {
    return serviceError(res, error);
  }
}
