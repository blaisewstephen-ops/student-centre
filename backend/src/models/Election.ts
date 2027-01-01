import { Document, model, Schema, Types } from 'mongoose';

export type ElectionPosition =
  | 'class_representative'
  | 'assistant_class_representative';

export type ElectionStatus =
  | 'registration'
  | 'voting'
  | 'lecturer_pending'
  | 'admin_review'
  | 'no_winner'
  | 'completed'
  | 'cancelled';

export interface IElectionCandidate {
  user: Types.ObjectId;
  registeredAt: Date;
  campaignRequestedAt?: Date;
}

export interface IElection extends Document {
  institution: string;
  institutionKey: string;
  unit: string;
  unitKey: string;
  position: ElectionPosition;
  status: ElectionStatus;
  createdBy: Types.ObjectId;
  candidates: IElectionCandidate[];
  registrationStartedAt: Date;
  registrationEndsAt: Date;
  votingStartedAt?: Date;
  votingEndsAt?: Date;
  lecturerDeadlineAt?: Date;
  eligibleStudentCount: number;
  studentVotesCount: number;
  winningCandidate?: Types.ObjectId;
  lecturerApproval?: {
    lecturer: Types.ObjectId;
    decision: 'approved' | 'rejected';
    votedAt: Date;
  };
  completedAt?: Date;
  winnerNotificationsSentAt?: Date;
  leadershipEndedAt?: Date;
  adminReviewReason?: string;
  activeElectionKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

const electionSchema = new Schema<IElection>(
  {
    institution: { type: String, required: true, trim: true, maxlength: 120 },
    institutionKey: { type: String, required: true, index: true },
    unit: { type: String, required: true, trim: true, maxlength: 60 },
    unitKey: { type: String, required: true, index: true },
    position: {
      type: String,
      enum: ['class_representative', 'assistant_class_representative'],
      required: true,
    },
    status: {
      type: String,
      enum: [
        'registration',
        'voting',
        'lecturer_pending',
        'admin_review',
        'no_winner',
        'completed',
        'cancelled',
      ],
      default: 'registration',
      required: true,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    candidates: [{
      user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
      registeredAt: { type: Date, required: true, default: Date.now },
      campaignRequestedAt: { type: Date },
    }],
    registrationStartedAt: { type: Date, required: true },
    registrationEndsAt: { type: Date, required: true },
    votingStartedAt: { type: Date },
    votingEndsAt: { type: Date },
    lecturerDeadlineAt: { type: Date },
    eligibleStudentCount: { type: Number, default: 0, min: 0 },
    studentVotesCount: { type: Number, default: 0, min: 0 },
    winningCandidate: { type: Schema.Types.ObjectId, ref: 'User' },
    lecturerApproval: {
      lecturer: { type: Schema.Types.ObjectId, ref: 'User' },
      decision: { type: String, enum: ['approved', 'rejected'] },
      votedAt: { type: Date },
    },
    completedAt: { type: Date },
    winnerNotificationsSentAt: { type: Date },
    leadershipEndedAt: { type: Date },
    adminReviewReason: { type: String, maxlength: 500 },
    activeElectionKey: { type: String, default: undefined },
  },
  { timestamps: true }
);

// Only one active election for a given institution, unit and position.
electionSchema.index(
  { activeElectionKey: 1 },
  { unique: true, sparse: true }
);

electionSchema.index({ status: 1, registrationEndsAt: 1 });
electionSchema.index({ status: 1, votingEndsAt: 1 });
electionSchema.index({ status: 1, lecturerDeadlineAt: 1 });
electionSchema.index({ winningCandidate: 1, status: 1, leadershipEndedAt: 1 });

export const Election = model<IElection>('Election', electionSchema);
