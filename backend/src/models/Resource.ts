import { Document, model, Schema, Types } from 'mongoose';

export type ResourceStatus = 'pending' | 'ready';

export interface IResource extends Document {
  _id: Types.ObjectId;
  institution: string;
  institutionKey: string;
  courseUnit: string;
  courseUnitKey: string;
  title: string;
  description: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  storageKey: string;
  thumbnailStorageKey?: string;
  thumbnailMimeType?: string;
  thumbnailFileSize?: number;
  uploadedBy: Types.ObjectId;
  status: ResourceStatus;
  uploadExpiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const resourceSchema = new Schema<IResource>(
  {
    institution: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    institutionKey: {
      type: String,
      required: true,
      index: true,
    },
    courseUnit: {
      type: String,
      required: true,
      trim: true,
      maxlength: 60,
    },
    courseUnitKey: {
      type: String,
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    fileName: {
      type: String,
      required: true,
      maxlength: 180,
    },
    mimeType: {
      type: String,
      required: true,
      maxlength: 100,
    },
    fileSize: {
      type: Number,
      required: true,
      min: 1,
      max: 50 * 1024 * 1024,
    },
    storageKey: {
      type: String,
      required: true,
      unique: true,
    },
    thumbnailStorageKey: {
      type: String,
      default: undefined,
    },
    thumbnailMimeType: {
      type: String,
      enum: ['image/jpeg', 'image/png', 'image/webp'],
    },
    thumbnailFileSize: {
      type: Number,
      min: 1,
      max: 5 * 1024 * 1024,
    },
    uploadedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['pending', 'ready'],
      default: 'pending',
      required: true,
    },
    uploadExpiresAt: { type: Date },
  },
  { timestamps: true }
);

resourceSchema.index({
  institutionKey: 1,
  courseUnitKey: 1,
  status: 1,
  createdAt: -1,
});

export const Resource = model<IResource>('Resource', resourceSchema);
