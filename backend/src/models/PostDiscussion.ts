import { Document, model, Schema, Types } from 'mongoose';

export type PostDiscussionKind = 'comment' | 'challenge';

export interface IPostDiscussion extends Document {
  _id: Types.ObjectId;
  post: Types.ObjectId;
  kind: PostDiscussionKind;
  author: Types.ObjectId;
  parentDiscussion: Types.ObjectId | null;
  text: string;
  createdAt: Date;
  updatedAt: Date;
}

const postDiscussionSchema = new Schema<IPostDiscussion>(
  {
    post: {
      type: Schema.Types.ObjectId,
      ref: 'Post',
      required: true,
      index: true,
    },
    kind: {
      type: String,
      enum: ['comment', 'challenge'],
      required: true,
    },
    author: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    parentDiscussion: {
      type: Schema.Types.ObjectId,
      ref: 'PostDiscussion',
      default: null,
    },
    text: {
      type: String,
      trim: true,
      required: true,
      maxlength: 2000,
    },
  },
  { timestamps: true }
);

postDiscussionSchema.index({ post: 1, kind: 1, createdAt: 1, _id: 1 });
postDiscussionSchema.index({ parentDiscussion: 1 });

export const PostDiscussion = model<IPostDiscussion>(
  'PostDiscussion',
  postDiscussionSchema
);
