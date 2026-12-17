import { Document, model, Schema, Types } from 'mongoose';

export interface IResourceComment extends Document {
  _id: Types.ObjectId;
  resource: Types.ObjectId;
  institutionKey: string;
  courseUnitKey: string;
  author: Types.ObjectId;
  parentComment: Types.ObjectId | null;
  text: string;
  createdAt: Date;
  updatedAt: Date;
}

const resourceCommentSchema = new Schema<IResourceComment>(
  {
    resource: {
      type: Schema.Types.ObjectId,
      ref: 'Resource',
      required: true,
      index: true,
    },
    institutionKey: { type: String, required: true, index: true },
    courseUnitKey: { type: String, required: true, index: true },
    author: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    parentComment: {
      type: Schema.Types.ObjectId,
      ref: 'ResourceComment',
      default: null,
      index: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 2000,
    },
  },
  { timestamps: true }
);

resourceCommentSchema.index({ resource: 1, createdAt: 1 });

export const ResourceComment = model<IResourceComment>(
  'ResourceComment',
  resourceCommentSchema
);
