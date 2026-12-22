import { Schema, model, Document, Types } from 'mongoose';

export interface IConversation extends Document {
  _id: Types.ObjectId;
  participants: Types.ObjectId[];
  isGroup: boolean;
  groupName?: string;
  groupAvatarUrl?: string;
  lastMessage?: Types.ObjectId;
  lastMessageAt?: Date;
  deletedFor?: Array<{ user: Types.ObjectId; at: Date }>;
  createdAt: Date;
  updatedAt: Date;
  focusState?: {
    unit: string;
    unitName: string;
    unitCode?: string;
    startedAt: Date;
    startedBy: Types.ObjectId;
  } | null;
  focusEvents?: Array<{
    unit: string;
    unitName: string;
    unitCode?: string;
    action: 'start' | 'stop';
    createdAt: Date;
    createdBy: Types.ObjectId;
  }>;
}

const conversationSchema = new Schema<IConversation>(
  {
    participants: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true,
      },
    ],
    isGroup: {
      type: Boolean,
      default: false,
    },
    groupName: {
      type: String,
      trim: true,
      maxlength: 60,
    },
    groupAvatarUrl: {
      type: String,
    },
    lastMessage: {
      type: Schema.Types.ObjectId,
      ref: 'Message',
    },
    lastMessageAt: {
      type: Date,
    },
    // Per-person "delete chat": hides everything up to `at` for that person only.
    deletedFor: [
      {
        user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        at: { type: Date, required: true },
      },
    ],
    focusState: {
      unit: { type: String, trim: true },
      unitName: { type: String, trim: true },
      unitCode: { type: String, trim: true },
      startedAt: { type: Date },
      startedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    },
    focusEvents: [{
      unit: { type: String, required: true },
      unitName: { type: String, required: true },
      unitCode: { type: String },
      action: { type: String, enum: ['start', 'stop'], required: true },
      createdAt: { type: Date, required: true },
      createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    }],
  },
  { timestamps: true }
);

// Speeds up "find my conversations" queries — most common query in the app
conversationSchema.index({ participants: 1, lastMessageAt: -1 });

export const Conversation = model<IConversation>('Conversation', conversationSchema);