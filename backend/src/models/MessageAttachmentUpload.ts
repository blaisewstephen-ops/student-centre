import { Schema, model, Document, Types } from 'mongoose';

export interface IMessageAttachmentUpload extends Document {
  owner: Types.ObjectId;
  conversation: Types.ObjectId;
  storageKey: string;
  originalName: string;
  mimeType: string;
  size: number;
  expiresAt?: Date;
  claimedAt?: Date;
  cleanupLeaseUntil?: Date;
  message?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const messageAttachmentUploadSchema =
  new Schema<IMessageAttachmentUpload>(
    {
      owner: {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        index: true,
      },
      conversation: {
        type: Schema.Types.ObjectId,
        ref: 'Conversation',
        required: true,
        index: true,
      },
      storageKey: {
        type: String,
        required: true,
        unique: true,
      },
      originalName: {
        type: String,
        required: true,
        maxlength: 255,
      },
      mimeType: {
        type: String,
        required: true,
        maxlength: 150,
      },
      size: {
        type: Number,
        required: true,
        min: 1,
        max: 10 * 1024 * 1024,
      },
      expiresAt: {
        type: Date,
      },
      claimedAt: {
        type: Date,
      },
      cleanupLeaseUntil: {
        type: Date,
      },
      message: {
        type: Schema.Types.ObjectId,
        ref: 'Message',
      },
    },
    { timestamps: true }
  );


messageAttachmentUploadSchema.index({
  owner: 1,
  conversation: 1,
  claimedAt: 1,
});
messageAttachmentUploadSchema.index({
  expiresAt: 1,
  claimedAt: 1,
  cleanupLeaseUntil: 1,
});

export const MessageAttachmentUpload = model<IMessageAttachmentUpload>(
  'MessageAttachmentUpload',
  messageAttachmentUploadSchema
);
