import { Types } from 'mongoose';
import { DeleteObjectCommand } from '@aws-sdk/client-s3';

import { getR2 } from '../config/r2';
import { getFirebaseAdminAuth, isFirebaseConfigured } from '../config/firebase';
import * as UserModule from '../models/User';
import * as ConversationModule from '../models/Conversation';
import * as MessageModule from '../models/Message';
import * as MessageAttachmentUploadModule from '../models/MessageAttachmentUpload';
import * as NotificationModule from '../models/Notification';
import * as PeerModule from '../models/Peer';
import * as PostModule from '../models/Post';
import * as PostDiscussionModule from '../models/PostDiscussion';
import * as PostDocumentUploadModule from '../models/PostDocumentUpload';
import * as EventModule from '../models/Event';
import * as EventAttendeeModule from '../models/EventAttendee';
import * as EventConferenceRoomModule from '../models/EventConferenceRoom';
import * as TimetableModule from '../models/Timetable';
import * as ReminderDeliveryModule from '../models/ReminderDelivery';
import * as ResourceModule from '../models/Resource';
import * as ResourceCommentModule from '../models/ResourceComment';
import * as CallInvitationModule from '../models/CallInvitation';
import * as ElectionVoteModule from '../models/ElectionVote';
import * as ElectionVoterModule from '../models/ElectionVoter';
import * as LecturerAssignmentModule from '../models/LecturerAssignment';
import * as AcademicProfileModule from '../models/AcademicProfile';
import * as AcademicCalendarModule from '../models/AcademicCalendar';
import * as AcademicCalendarDeliveryModule from '../models/AcademicCalendarDelivery';
import * as AcademicInstitutionSubmissionModule from '../models/AcademicInstitutionSubmission';
import * as EmailVerificationModule from '../models/EmailVerification';
import * as EmailVerificationReservationModule from '../models/EmailVerificationReservation';
import * as PasswordChangeVerificationModule from '../models/PasswordChangeVerification';
import * as PasswordResetModule from '../models/PasswordReset';
import * as PasswordResetReservationModule from '../models/PasswordResetReservation';
import * as UserMfaModule from '../models/UserMfa';

const OWNER_FIELDS = ['uploadedBy', 'uploader', 'author', 'owner', 'user', 'createdBy'];

/** Mongoose models are functions carrying a schema and a collection. */
function modelOf(mod: any): any {
  if (mod?.default?.schema && mod.default.collection) return mod.default;
  return Object.values(mod).find(
    (value: any) => typeof value === 'function' && value.schema && value.collection
  );
}

function loadModels() {
  return {
    user: modelOf(UserModule),
    conversation: modelOf(ConversationModule),
    message: modelOf(MessageModule),
    messageUpload: modelOf(MessageAttachmentUploadModule),
    notification: modelOf(NotificationModule),
    peer: modelOf(PeerModule),
    post: modelOf(PostModule),
    postDiscussion: modelOf(PostDiscussionModule),
    postUpload: modelOf(PostDocumentUploadModule),
    event: modelOf(EventModule),
    eventAttendee: modelOf(EventAttendeeModule),
    eventRoom: modelOf(EventConferenceRoomModule),
    timetable: modelOf(TimetableModule),
    reminderDelivery: modelOf(ReminderDeliveryModule),
    resource: modelOf(ResourceModule),
    resourceComment: modelOf(ResourceCommentModule),
    callInvitation: modelOf(CallInvitationModule),
    electionVote: modelOf(ElectionVoteModule),
    electionVoter: modelOf(ElectionVoterModule),
    lecturerAssignment: modelOf(LecturerAssignmentModule),
    academicProfile: modelOf(AcademicProfileModule),
    academicCalendar: modelOf(AcademicCalendarModule),
    calendarDelivery: modelOf(AcademicCalendarDeliveryModule),
    institutionSubmission: modelOf(AcademicInstitutionSubmissionModule),
    emailVerification: modelOf(EmailVerificationModule),
    emailReservation: modelOf(EmailVerificationReservationModule),
    passwordChange: modelOf(PasswordChangeVerificationModule),
    passwordReset: modelOf(PasswordResetModule),
    passwordResetReservation: modelOf(PasswordResetReservationModule),
    userMfa: modelOf(UserMfaModule),
  };
}

type Models = ReturnType<typeof loadModels>;

interface Step {
  label: string;
  model: any;
  filter: Record<string, unknown>;
  update?: Record<string, unknown>;
}

export interface PurgeReport {
  found: boolean;
  executed: boolean;
  steps: { label: string; matched: number; skipped?: string }[];
  storageKeys: number;
  firebaseAccount: boolean;
}

/** Filter on whichever of the given fields exist in the schema; null if none do. */
function anyOf(model: any, fields: string[], value: unknown): Record<string, unknown> | null {
  if (!model?.schema) return null;
  const present = fields.filter((field) => model.schema.path(field));
  if (!present.length) return null;
  return present.length === 1
    ? { [present[0]]: value }
    : { $or: present.map((field) => ({ [field]: value })) };
}

async function collectStorageKeys(m: Models, id: Types.ObjectId): Promise<string[]> {
  const keys = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) keys.add(value.trim());
  };

  const user: any = await m.user.collection.findOne(
    { _id: id },
    {
      projection: {
        avatarStorageKey: 1,
        coverStorageKey: 1,
        pendingAvatarStorageKey: 1,
        pendingCoverStorageKey: 1,
      },
    }
  );
  if (user) {
    ['avatarStorageKey', 'coverStorageKey', 'pendingAvatarStorageKey', 'pendingCoverStorageKey']
      .forEach((field) => add(user[field]));
  }

  const sources: { model: any; fields: string[]; keys: string[] }[] = [
    { model: m.resource, fields: OWNER_FIELDS, keys: ['storageKey', 'thumbnailStorageKey'] },
    { model: m.post, fields: ['author'], keys: ['documentStorageKey'] },
    { model: m.postUpload, fields: ['uploadedBy'], keys: ['storageKey'] },
    { model: m.messageUpload, fields: ['owner'], keys: ['storageKey'] },
  ];

  for (const source of sources) {
    const filter = anyOf(source.model, source.fields, id);
    if (!filter) continue;
    const projection = Object.fromEntries(source.keys.map((key) => [key, 1]));
    const docs: any[] = await source.model.collection.find(filter, { projection }).toArray();
    docs.forEach((doc) => source.keys.forEach((key) => add(doc[key])));
  }

  return [...keys];
}

async function deleteStorageKeys(keys: string[]): Promise<void> {
  if (!keys.length) return;
  const r2: any = getR2();

  for (const key of keys) {
    try {
      await r2.client.send(new DeleteObjectCommand({ Bucket: r2.bucket, Key: key }));
    } catch (error) {
      // A missing or already-removed file must not block account deletion.
      console.error(
        '[AccountPurge] Could not delete stored file:',
        key,
        error instanceof Error ? error.message : String(error)
      );
    }
  }
}

async function buildSteps(
  m: Models,
  id: Types.ObjectId
): Promise<{ steps: Step[]; skipped: { label: string; reason: string }[] }> {
  const steps: Step[] = [];
  const skipped: { label: string; reason: string }[] = [];

  const add = (
    label: string,
    model: any,
    filter: Record<string, unknown> | null,
    update?: Record<string, unknown>
  ) => {
    if (!model) {
      skipped.push({ label, reason: 'model not found' });
      return;
    }
    if (!filter) {
      skipped.push({ label, reason: 'no matching owner field in schema' });
      return;
    }
    steps.push({ label, model, filter, update });
  };

  // 1:1 conversations are removed entirely; group conversations just lose the member.
  const smallConversations: any[] = await m.conversation.collection
    .find(
      { participants: id, $expr: { $lte: [{ $size: '$participants' }, 2] } },
      { projection: { _id: 1 } }
    )
    .toArray();
  const smallIds = smallConversations.map((doc) => doc._id);

  if (smallIds.length) {
    add('messages in 1:1 conversations', m.message,
      anyOf(m.message, ['conversation'], { $in: smallIds }));
    add('1:1 conversations', m.conversation, { _id: { $in: smallIds } });
  }

  add('messages sent by the student', m.message, { sender: id });
  add('message receipts', m.message,
    {
      $or: [
        { readBy: id },
        { deliveredTo: id },
        { deletedFor: id },
        { 'focusDownloadAssignments.recipient': id },
      ],
    },
    {
      $pull: {
        readBy: id,
        deliveredTo: id,
        deletedFor: id,
        focusDownloadAssignments: { recipient: id },
      },
    });
  add('group conversation membership', m.conversation,
    { $or: [{ participants: id }, { 'deletedFor.user': id }] },
    { $pull: { participants: id, deletedFor: { user: id } } });

  add('message upload records', m.messageUpload, { owner: id });
  add('notifications', m.notification, { $or: [{ recipient: id }, { sender: id }] });
  add('peer connections', m.peer, { $or: [{ user: id }, { peer: id }] });

  // Posts and what hangs off them.
  const posts: any[] = await m.post.collection.find({ author: id }, { projection: { _id: 1 } }).toArray();
  const postIds = posts.map((doc) => doc._id);
  if (postIds.length) {
    add('discussions on the student\'s posts', m.postDiscussion,
      anyOf(m.postDiscussion, ['post', 'postId'], { $in: postIds }));
    add('notifications about the student\'s posts', m.notification, { postId: { $in: postIds } });
  }
  add('posts', m.post, { author: id });
  add('post discussions written by the student', m.postDiscussion, { author: id });
  add('post document uploads', m.postUpload, { uploadedBy: id });

  // Events the student created.
  const events: any[] = await m.event.collection.find({ createdBy: id }, { projection: { _id: 1 } }).toArray();
  const eventIds = events.map((doc) => doc._id);
  if (eventIds.length) {
    add('attendees of the student\'s events', m.eventAttendee,
      anyOf(m.eventAttendee, ['event', 'eventId'], { $in: eventIds }));
    add('conference rooms of the student\'s events', m.eventRoom,
      anyOf(m.eventRoom, ['event', 'eventId'], { $in: eventIds }));
    add('notifications about the student\'s events', m.notification, { eventId: { $in: eventIds } });
  }
  add('events', m.event, { createdBy: id });
  add('event consultant listings', m.event, { consultants: id }, { $pull: { consultants: id } });
  add('event attendance', m.eventAttendee, { user: id });

  add('timetables', m.timetable, anyOf(m.timetable, OWNER_FIELDS, id));
  add('reminder deliveries', m.reminderDelivery, anyOf(m.reminderDelivery, ['recipient', 'user'], id));
  add('library resources', m.resource, anyOf(m.resource, OWNER_FIELDS, id));
  add('resource comments', m.resourceComment, anyOf(m.resourceComment, OWNER_FIELDS, id));
  add('call invitations', m.callInvitation,
    anyOf(m.callInvitation, ['user', 'caller', 'recipient'], id));

  add('election votes', m.electionVote, { voter: id });
  add('election voter records', m.electionVoter, { user: id });
  add('lecturer assignments', m.lecturerAssignment, { lecturer: id });

  add('academic profile', m.academicProfile, { user: id });
  add('academic calendar', m.academicCalendar, { user: id });
  add('academic calendar deliveries', m.calendarDelivery, { recipient: id });
  add('catalogue submissions', m.institutionSubmission, { user: id });

  add('email verifications', m.emailVerification, { user: id });
  add('email verification reservations', m.emailReservation, { user: id });
  add('password change verifications', m.passwordChange, { user: id });
  add('password resets', m.passwordReset, { user: id });
  add('password reset reservations', m.passwordResetReservation, { user: id });
  add('two-step verification (secrets, passkeys, backup codes)', m.userMfa, { userId: id });

  add('other users\' mute lists', m.user, { mutedUsers: id }, { $pull: { mutedUsers: id } });

  return { steps, skipped };
}

/**
 * Permanently removes a student's data. With dryRun it only counts what would go.
 * The user row is deleted last so a failed run can simply be retried.
 */
export async function purgeUser(
  userId: string,
  options: { dryRun: boolean; requireDue: boolean }
): Promise<PurgeReport> {
  const m = loadModels();
  const id = new Types.ObjectId(userId);

  const user: any = await m.user.collection.findOne(
    { _id: id },
    { projection: { firebaseUid: 1, deletionScheduledFor: 1 } }
  );

  const report: PurgeReport = {
    found: Boolean(user),
    executed: false,
    steps: [],
    storageKeys: 0,
    firebaseAccount: Boolean(user?.firebaseUid),
  };
  if (!user) return report;

  if (options.requireDue) {
    const due = user.deletionScheduledFor instanceof Date
      && user.deletionScheduledFor.getTime() <= Date.now();
    if (!due) throw new Error('Account deletion is not due.');
  }

  const { steps, skipped } = await buildSteps(m, id);
  const storageKeys = await collectStorageKeys(m, id);
  report.storageKeys = storageKeys.length;

  for (const step of steps) {
    const matched = await step.model.collection.countDocuments(step.filter);
    report.steps.push({ label: step.label, matched });
  }
  for (const item of skipped) {
    report.steps.push({ label: item.label, matched: 0, skipped: item.reason });
  }

  if (options.dryRun) return report;

  await deleteStorageKeys(storageKeys);

  for (const step of steps) {
    if (step.update) {
      await step.model.collection.updateMany(step.filter, step.update);
    } else {
      await step.model.collection.deleteMany(step.filter);
    }
  }

  if (user.firebaseUid && isFirebaseConfigured()) {
    try {
      await getFirebaseAdminAuth().deleteUser(user.firebaseUid);
    } catch (error: any) {
      if (error?.code !== 'auth/user-not-found') throw error;
    }
  }

  await m.user.collection.deleteOne({ _id: id });
  report.executed = true;
  return report;
}
