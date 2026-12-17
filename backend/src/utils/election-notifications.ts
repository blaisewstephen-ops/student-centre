import { Types } from 'mongoose';
import { AcademicProfile } from '../models/AcademicProfile';
import { Election } from '../models/Election';
import { LecturerAssignment } from '../models/LecturerAssignment';
import { Notification, NotificationType } from '../models/Notification';
import { User } from '../models/User';
import { sendExpoElectionPush } from './push';

type ElectionNotificationType =
  | 'election_registration'
  | 'election_campaign'
  | 'election_voting'
  | 'election_lecturer'
  | 'election_lecturer_reminder'
  | 'election_admin_review'
  | 'election_result'
  | 'election_winner_congratulations'
  | 'election_leader_announcement';

interface NotifyOptions {
  senderId?: string;
  pushTitle: string;
  dedupeScope?: string;
}

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isDuplicateKey(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: number }).code === 11000
  );
}

async function createElectionNotification(
  recipientId: string,
  electionId: string,
  type: ElectionNotificationType,
  content: string,
  options: NotifyOptions
): Promise<boolean> {
  const scope = options.dedupeScope || type;
  const dedupeKey = [
    electionId,
    type,
    recipientId,
    scope,
  ].join(':');

  try {
    const result = await Notification.updateOne(
      { dedupeKey },
      {
        $setOnInsert: {
          recipient: recipientId,
          ...(options.senderId ? { sender: options.senderId } : {}),
          type: type as NotificationType,
          content: content.slice(0, 200),
          electionId,
          dedupeKey,
          isRead: false,
          actionTaken: false,
        },
      },
      { upsert: true }
    );

    if (result.upsertedCount > 0) {
      void sendExpoElectionPush(
        recipientId,
        options.pushTitle,
        content,
        electionId,
        type
      );

      return true;
    }

    return false;
  } catch (error) {
    if (isDuplicateKey(error)) return false;

    console.error(
      '[Election Notifications] Could not create notification:',
      error
    );
    throw error;
  }
}

/**
 * Sends a private election-victory notification to the actual winner.
 */
export async function notifyElectionWinner(
  electionId: string,
  winnerId: string,
  content: string,
  options: NotifyOptions
): Promise<boolean> {
  if (
    !Types.ObjectId.isValid(electionId) ||
    !Types.ObjectId.isValid(winnerId)
  ) {
    throw new Error('Invalid election or winner ID.');
  }

  const election = await Election.findById(electionId).select('winningCandidate');

  if (!election || election.winningCandidate?.toString() !== winnerId) {
    throw new Error('Winner does not match this election.');
  }

  return createElectionNotification(
    winnerId,
    electionId,
    'election_winner_congratulations',
    content,
    options
  );
}

/**
 * Notifies verified, onboarded students enrolled in this exact
 * institution and course unit.
 */
export async function notifyEligibleElectionStudents(
  electionId: string,
  type: ElectionNotificationType,
  content: string,
  options: NotifyOptions
): Promise<{ matched: number; created: number }> {
  if (!Types.ObjectId.isValid(electionId)) {
    throw new Error('Invalid election ID.');
  }

  const election = await Election.findById(electionId);

  if (!election) {
    throw new Error('Election not found.');
  }

  const profiles = await AcademicProfile.find({
    institution: new RegExp(
      `^${escapeRegex(election.institution)}$`,
      'i'
    ),
  }).select('user institution mainUnits commonUnits otherUnits');

  const eligibleProfileIds = profiles
    .filter((profile) => {
      const units = [
        ...(profile.mainUnits || []),
        ...(profile.commonUnits || []),
        ...(profile.otherUnits || []),
      ];

      return (
        normalize(profile.institution) === election.institutionKey &&
        units.some((unit) => normalize(unit) === election.unitKey)
      );
    })
    .map((profile) => profile.user);

  const eligibleUsers = await User.find({
    _id: { $in: eligibleProfileIds },
    isVerified: true,
    onboardingComplete: true,
    ...(options.senderId
      ? { _id: { $in: eligibleProfileIds, $ne: options.senderId } }
      : {}),
  }).select('_id');

  let created = 0;

  for (const user of eligibleUsers) {
    const wasCreated = await createElectionNotification(
      user._id.toString(),
      electionId,
      type,
      content,
      options
    );

    if (wasCreated) created += 1;
  }

  return {
    matched: eligibleUsers.length,
    created,
  };
}

/**
 * Notifies only the verified lecturer assigned to this election's
 * exact institution and course unit.
 */
export async function notifyVerifiedElectionLecturer(
  electionId: string,
  content: string,
  options: NotifyOptions
): Promise<boolean> {
  if (!Types.ObjectId.isValid(electionId)) {
    throw new Error('Invalid election ID.');
  }

  const election = await Election.findById(electionId);

  if (!election) {
    throw new Error('Election not found.');
  }

  const assignment = await LecturerAssignment.findOne({
    institutionKey: election.institutionKey,
    unitKey: election.unitKey,
    status: 'verified',
  }).select('lecturer');

  if (!assignment) {
    return false;
  }

  const lecturer = await User.findOne({
    _id: assignment.lecturer,
    isVerified: true,
    onboardingComplete: true,
  }).select('_id');

  if (!lecturer) {
    return false;
  }

  return createElectionNotification(
    lecturer._id.toString(),
    electionId,
    'election_lecturer',
    content,
    options
  );
}
