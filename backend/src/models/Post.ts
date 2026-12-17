import { Document, model, Schema, Types } from 'mongoose';

export interface IPost extends Document {
  _id: Types.ObjectId;
  author: Types.ObjectId;
  courseUnit: string;
  courseUnitKey: string;
  text: string;
  backgroundStyle: string;
  mediaUrl: string;
  mediaPublicId: string;
  mediaResourceType: 'image' | 'video' | '';
  documentUrl: string;
  documentStorageKey: string;
  documentPublicId: string;
  documentFileName: string;
  documentExtension: 'pdf' | 'docx' | 'txt' | '';
  createdAt: Date;
  updatedAt: Date;
}

const postSchema = new Schema<IPost>(
  {
    author: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    courseUnit: { type: String, required: true, trim: true, maxlength: 60 },
    courseUnitKey: { type: String, required: true, trim: true, maxlength: 60 },
    text: { type: String, trim: true, maxlength: 5000, default: '' },
    backgroundStyle: { type: String, default: '' },
    mediaUrl: { type: String, default: '' },
    mediaPublicId: { type: String, default: '' },
    mediaResourceType: { type: String, enum: ['image', 'video', ''], default: '' },
    documentUrl: { type: String, default: '' },
    documentStorageKey: { type: String, default: '' },
    documentPublicId: { type: String, default: '' },
    documentFileName: { type: String, default: '' },
    documentExtension: { type: String, enum: ['pdf', 'docx', 'txt', ''], default: '' },
  },
  { timestamps: true }
);

postSchema.index({ courseUnitKey: 1, createdAt: -1, _id: -1 });

export const Post = model<IPost>('Post', postSchema);
