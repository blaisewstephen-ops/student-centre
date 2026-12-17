import { Document, model, Schema, Types } from 'mongoose';

export interface IGlobalAcademicSubject extends Document {
  _id: Types.ObjectId;
  canonicalTitle: string;
  normalizedTitle: string;
  description?: string;
  subjectCategory?: string;
  status: 'active' | 'inactive';
  createdAt: Date;
  updatedAt: Date;
}

const globalAcademicSubjectSchema =
  new Schema<IGlobalAcademicSubject>(
    {
      canonicalTitle: {
        type: String,
        required: true,
        trim: true,
        maxlength: 180,
      },
      normalizedTitle: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        maxlength: 180,
      },
      description: {
        type: String,
        trim: true,
        maxlength: 2000,
      },
      subjectCategory: {
        type: String,
        trim: true,
        maxlength: 120,
      },
      status: {
        type: String,
        enum: ['active', 'inactive'],
        default: 'active',
        required: true,
      },
    },
    { timestamps: true }
  );

globalAcademicSubjectSchema.index({
  normalizedTitle: 1,
  status: 1,
});

globalAcademicSubjectSchema.index({ status: 1 });

export const GlobalAcademicSubject =
  model<IGlobalAcademicSubject>(
    'GlobalAcademicSubject',
    globalAcademicSubjectSchema
  );
