import { Schema, model, Document, Types } from 'mongoose';

export type CallType = 'audio' | 'video';
export type CallStatus =
  | 'ringing'
  | 'active'
  | 'declined'
  | 'ended'
  | 'expired';

export interface ICallParticipant {
  user: Types.ObjectId;
  status: 'invited' | 'accepted' | 'declined' | 'left';
  joinedAt?: Date;
}

export interface ICallInvitation extends Document {
  caller: Types.ObjectId;
  recipient: Types.ObjectId;
  participants: ICallParticipant[];
  callType: CallType;
  status: CallStatus;
  roomName: string;
  activePairKey?: string;
  expiresAt: Date;
  startedAt?: Date;
  endedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const participantSchema = new Schema<ICallParticipant>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    status: {
      type: String,
      enum: ['invited', 'accepted', 'declined', 'left'],
      required: true,
    },
    joinedAt: Date,
  },
  { _id: false }
);

const callInvitationSchema = new Schema<ICallInvitation>(
  {
    caller: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    recipient: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    participants: {
      type: [participantSchema],
      required: true,
    },
    callType: {
      type: String,
      enum: ['audio', 'video'],
      required: true,
    },
    status: {
      type: String,
      enum: ['ringing', 'active', 'declined', 'ended', 'expired'],
      default: 'ringing',
      index: true,
    },
    activePairKey: { type: String, unique: true, sparse: true },
    roomName: {
      type: String,
      required: true,
      unique: true,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
    startedAt: Date,
    endedAt: Date,
  },
  { timestamps: true }
);

callInvitationSchema.index({ caller: 1, recipient: 1, status: 1 });
callInvitationSchema.index({ 'participants.user': 1, createdAt: -1 });

export const CallInvitation = model<ICallInvitation>(
  'CallInvitation',
  callInvitationSchema
);
