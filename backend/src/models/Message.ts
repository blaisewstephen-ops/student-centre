import { Schema, model, Document, Types } from 'mongoose';

export interface IMessage extends Document {
  _id: Types.ObjectId;
  conversation: Types.ObjectId;
  sender: Types.ObjectId;
  clientMessageId?: string;
  content: string;
  attachmentUrl?: string;
  attachmentType?: 'image' | 'video' | 'file' | 'audio' | null;
  attachmentName?: string;
  attachmentMimeType?: string;
  attachmentExtension?: string;
  readBy: Types.ObjectId[];
  deliveredTo: Types.ObjectId[];
  isDeleted: boolean;
  isEdited?: boolean;
  replyTo?: Types.ObjectId | null;
  deletedFor: Types.ObjectId[];
  focusDownloadAssignments?: Array<{
    recipient: Types.ObjectId;
    courseUnit: string;
    assignedAt: Date;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

const messageSchema = new Schema<IMessage>(
  {
    conversation: {
      type: Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
      index: true,
    },
    sender: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    clientMessageId: {
      type: String,
      trim: true,
    },
    content: {
      type: String,
      trim: true,
      maxlength: 5000,
      default: '',
    },
    attachmentUrl: {
      type: String,
    },
    attachmentType: {
      type: String,
      enum: ['image', 'video', 'file', 'audio', null],
      default: null,
    },
    attachmentName: { type: String },
    attachmentMimeType: { type: String },
    attachmentExtension: { type: String },
    readBy: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    deliveredTo: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    isDeleted: {
      type: Boolean,
      default: false,
    },
    isEdited: {
      type: Boolean,
      default: false,
    },
    replyTo: {
      type: Schema.Types.ObjectId,
      ref: 'Message',
      default: null,
    },
    deletedFor: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    focusDownloadAssignments: [{
      recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true },
      courseUnit: { type: String, required: true, trim: true },
      assignedAt: { type: Date, required: true, default: Date.now },
    }],
  },
  { timestamps: true }
);

// Speeds up "load messages for this conversation, newest first"
messageSchema.index({ conversation: 1, createdAt: -1 });
messageSchema.index(
  { sender: 1, conversation: 1, clientMessageId: 1 },
  {
    unique: true,
    partialFilterExpression: { clientMessageId: { $type: 'string' } },
  }
);

export const Message = model<IMessage>('Message', messageSchema);
