import { Schema, model, Document, Types } from 'mongoose';

export interface IPasswordChangeVerification extends Document {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  codeHash?: string;
  proofHash?: string;
  expiresAt: Date;
  proofExpiresAt?: Date;
  cleanupAt: Date;
  attempts: number;
  lastSentAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const passwordChangeVerificationSchema =
  new Schema<IPasswordChangeVerification>(
    {
      user: {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        unique: true,
      },
      codeHash: {
        type: String,
        select: false,
      },
      proofHash: {
        type: String,
        select: false,
      },
      expiresAt: {
        type: Date,
        required: true,
      },
      proofExpiresAt: {
        type: Date,
      },
      cleanupAt: {
        type: Date,
        required: true,
        index: { expires: 0 },
      },
      attempts: {
        type: Number,
        default: 0,
        min: 0,
      },
      lastSentAt: {
        type: Date,
        required: true,
      },
    },
    { timestamps: true }
  );

export const PasswordChangeVerification = model<IPasswordChangeVerification>(
  'PasswordChangeVerification',
  passwordChangeVerificationSchema
);
