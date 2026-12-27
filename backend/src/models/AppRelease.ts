import { Document, model, Schema, Types } from 'mongoose';

export type AppReleaseStatus =
  | 'pending'
  | 'draft'
  | 'published'
  | 'superseded'
  | 'withdrawn';

export interface IAppRelease extends Document {
  _id: Types.ObjectId;
  versionCode: number;
  versionName: string;
  notes: string;
  mandatory: boolean;
  status: AppReleaseStatus;
  storageKey: string;
  fileName: string;
  fileSize: number;
  sha256?: string;
  createdBy: Types.ObjectId;
  publishedAt?: Date;
  publishedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const appReleaseSchema = new Schema<IAppRelease>(
  {
    versionCode: { type: Number, required: true, unique: true },
    versionName: { type: String, required: true, trim: true, maxlength: 30 },
    notes: { type: String, default: '', maxlength: 2000 },
    mandatory: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ['pending', 'draft', 'published', 'superseded', 'withdrawn'],
      required: true,
      default: 'pending',
      index: true,
    },
    storageKey: { type: String, required: true },
    fileName: { type: String, required: true },
    fileSize: { type: Number, default: 0 },
    sha256: { type: String },
    createdBy: { type: Schema.Types.ObjectId, ref: 'AdminUser', required: true },
    publishedAt: { type: Date },
    publishedBy: { type: Schema.Types.ObjectId, ref: 'AdminUser' },
  },
  { timestamps: true }
);

export const AppRelease = model<IAppRelease>('AppRelease', appReleaseSchema);
