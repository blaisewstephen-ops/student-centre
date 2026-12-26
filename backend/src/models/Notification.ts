import { Schema, model, Document, Types } from 'mongoose';

export type NotificationType =
  | 'message'
  | 'mention'
  | 'friend_request'
  | 'peer_request'
  | 'system'
  | 'election_registration'
  | 'election_campaign'
  | 'election_voting'
  | 'election_lecturer'
  | 'election_lecturer_reminder'
  | 'election_admin_review'
  | 'election_result'
  | 'election_winner_congratulations'
  | 'election_leader_announcement'
  | 'incoming_call'
  | 'event'
  | 'discussion'
  | 'academic_calendar'
  | 'account_deletion';

export interface INotification extends Document {
  _id: Types.ObjectId;
  recipient: Types.ObjectId;
  sender?: Types.ObjectId;
  type: NotificationType;
  content: string;
  relatedConversation?: Types.ObjectId;
  electionId?: Types.ObjectId;
  callId?: Types.ObjectId;
  eventId?: Types.ObjectId;
  eventTitle?: string;
  eventThumbnailUrl?: string;
  eventAction?: 'invitation' | 'updated' | 'reminder' | 'ended';
  eventStartAt?: Date;
  eventEndAt?: Date;
  postId?: Types.ObjectId;
  discussionId?: Types.ObjectId;
  discussionKind?: 'comment' | 'challenge';
  parentDiscussionId?: Types.ObjectId;
  academicCampaignType?: 'semester_completion' | 'semester_commencement';
  academicYear?: string;
  semesterNumber?: number;
  yearOfStudy?: string;
  isFinalSemester?: boolean;
  academicPeriodKey?: string;
  dedupeKey?: string;
  endedPushStatus?: 'pending' | 'processing' | 'sent' | 'no_tokens' | 'failed';
  endedPushAttempts?: number;
  endedPushLeaseUntil?: Date;
  endedPushNextAttemptAt?: Date;
  endedPushLastError?: string;
  isRead: boolean;
  actionTaken: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    recipient: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    sender: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    type: {
      type: String,
      enum: [
        'message',
        'mention',
        'friend_request',
        'peer_request',
        'system',
        'election_registration',
        'election_campaign',
        'election_voting',
        'election_lecturer',
        'election_lecturer_reminder',
        'election_admin_review',
        'election_result',
        'election_winner_congratulations',
        'election_leader_announcement',
        'incoming_call',
        'event',
        'discussion',
        'academic_calendar',
        'account_deletion',
      ],
      required: true,
    },
    content: {
      type: String,
      required: true,
      maxlength: 200,
    },
    relatedConversation: {
      type: Schema.Types.ObjectId,
      ref: 'Conversation',
    },
    electionId: {
      type: Schema.Types.ObjectId,
      ref: 'Election',
      index: true,
    },
    callId: {
      type: Schema.Types.ObjectId,
      ref: 'CallInvitation',
      index: true,
    },
    eventId: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      index: true,
    },
    eventTitle: { type: String, trim: true, maxlength: 120 },
    eventThumbnailUrl: { type: String, trim: true, maxlength: 1000 },
    eventAction: {
      type: String,
      enum: ['invitation', 'updated', 'reminder', 'ended'],
    },
    eventStartAt: { type: Date },
    eventEndAt: { type: Date },
    postId: { type: Schema.Types.ObjectId, ref: 'Post', index: true },
    discussionId: { type: Schema.Types.ObjectId, ref: 'PostDiscussion' },
    discussionKind: { type: String, enum: ['comment', 'challenge'] },
    parentDiscussionId: { type: Schema.Types.ObjectId, ref: 'PostDiscussion' },
    academicCampaignType: {
      type: String,
      enum: ['semester_completion', 'semester_commencement'],
      required: function (this: any) {
        return Boolean(this.academicPeriodKey);
      },
    },
    academicYear: {
      type: String,
      match: /^\d{4}\/\d{4}$/,
      required: function (this: any) {
        return Boolean(this.academicCampaignType);
      },
    },
    semesterNumber: {
      type: Number,
      min: 1,
      max: 4,
      required: function (this: any) {
        return Boolean(this.academicCampaignType);
      },
    },
    yearOfStudy: {
      type: String,
      trim: true,
      maxlength: 30,
      required: function (this: any) {
        return Boolean(this.academicCampaignType);
      },
      validate: {
        validator: (value: unknown) =>
          typeof value === 'string' && value.trim().length > 0,
        message: 'Campaign yearOfStudy must be a non-empty string.',
      },
    },
    isFinalSemester: { type: Boolean },
    academicPeriodKey: {
      type: String,
      trim: true,
      maxlength: 100,
      required: function (this: any) {
        return Boolean(this.academicCampaignType);
      },
    },
    dedupeKey: {
      type: String,
      maxlength: 250,
    },
    endedPushStatus: {
      type: String,
      enum: ['pending', 'processing', 'sent', 'no_tokens', 'failed'],
    },
    endedPushAttempts: { type: Number, min: 0, default: 0 },
    endedPushLeaseUntil: { type: Date },
    endedPushNextAttemptAt: { type: Date },
    endedPushLastError: { type: String, maxlength: 500 },
    isRead: {
      type: Boolean,
      default: false,
    },
    actionTaken: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

notificationSchema.index({ recipient: 1, createdAt: -1 });
notificationSchema.index(
  { dedupeKey: 1 },
  { unique: true, sparse: true }
);
notificationSchema.index({
  eventAction: 1,
  endedPushStatus: 1,
  endedPushNextAttemptAt: 1,
  endedPushLeaseUntil: 1,
});

export const Notification = model<INotification>(
  'Notification',
  notificationSchema
);
