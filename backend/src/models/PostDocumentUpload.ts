import { Document, model, Schema, Types } from 'mongoose';

export type PostDocumentMimeType =
  | 'application/pdf'
  | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  | 'text/plain';

export interface IPostDocumentUpload extends Document {
  _id: Types.ObjectId;
  uploadedBy: Types.ObjectId;
  storageKey: string;
  fileName: string;
  mimeType: PostDocumentMimeType;
  fileSize: number;
  status: 'pending' | 'ready' | 'consumed';
  uploadExpiresAt: Date;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const postDocumentUploadSchema = new Schema<IPostDocumentUpload>(
  {
    uploadedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    storageKey: { type: String, required: true, unique: true },
    fileName: { type: String, required: true, maxlength: 255 },
    mimeType: {
      type: String,
      enum: [
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'text/plain',
      ],
      required: true,
    },
    fileSize: { type: Number, required: true, min: 1 },
    status: {
      type: String,
      enum: ['pending', 'ready', 'consumed'],
      default: 'pending',
      index: true,
    },
    uploadExpiresAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

postDocumentUploadSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0 }
);

export const PostDocumentUpload = model<IPostDocumentUpload>(
  'PostDocumentUpload',
  postDocumentUploadSchema
);
