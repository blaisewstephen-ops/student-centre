import { Document, model, Schema, Types } from 'mongoose';

export interface IAcademicField extends Document {
  _id: Types.ObjectId;
  classification: string;
  classificationVersion: string;
  code: string;
  title: string;
  level: 'broad' | 'narrow' | 'detailed';
  parentFieldId?: Types.ObjectId;
  status: 'active' | 'inactive';
  createdAt: Date;
  updatedAt: Date;
}

const academicFieldSchema = new Schema<IAcademicField>(
  {
    classification: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 40,
    },
    classificationVersion: {
      type: String,
      required: true,
      trim: true,
      maxlength: 30,
    },
    code: {
      type: String,
      required: true,
      trim: true,
      maxlength: 20,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 180,
    },
    level: {
      type: String,
      enum: ['broad', 'narrow', 'detailed'],
      required: true,
    },
    parentFieldId: {
      type: Schema.Types.ObjectId,
      ref: 'AcademicField',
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

academicFieldSchema.index(
  { classification: 1, classificationVersion: 1, code: 1 },
  { unique: true }
);

academicFieldSchema.index({ parentFieldId: 1, status: 1 });

academicFieldSchema.index({ classification: 1, status: 1 });

export const AcademicField = model<IAcademicField>(
  'AcademicField',
  academicFieldSchema
);
