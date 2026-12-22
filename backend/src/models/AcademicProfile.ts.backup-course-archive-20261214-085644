import { Document, model, Schema, Types } from 'mongoose';

export interface IAcademicUnitDetail {
  category: 'mainUnits' | 'commonUnits' | 'otherUnits';
  unit: string;
  fullName?: string;
  code?: string;
}

export interface IAcademicProfile extends Document {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  institutionId?: Types.ObjectId;
  programmeOfferingId?: Types.ObjectId;
  country: string;
  institution: string;
  institutionCategory?: 'university' | 'college' | 'polytechnic' | 'national_polytechnic' | 'tvet' | 'vocational' | 'specialized' | 'other';
  levelOfStudy: string;
  yearOfStudy: string;
  program: string;
  mainUnits: string[];
  commonUnits: string[];
  otherUnits: string[];
  unitDetails?: IAcademicUnitDetail[];
  subjectCombinations?: string[];
  activeUnit: string;
  shareCode: string;
  createdAt: Date;
  updatedAt: Date;
}

const unitSchema = {
  type: String,
  trim: true,
  minlength: 1,
  maxlength: 60,
};

const academicUnitDetailSchema = new Schema<IAcademicUnitDetail>(
  {
    category: {
      type: String,
      required: true,
      enum: ['mainUnits', 'commonUnits', 'otherUnits'],
    },
    unit: { type: String, required: true, trim: true, minlength: 1, maxlength: 60 },
    fullName: { type: String, trim: true, maxlength: 120 },
    code: { type: String, trim: true, maxlength: 40 },
  },
  { _id: false }
);

const academicProfileSchema = new Schema<IAcademicProfile>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    institutionId: {
      type: Schema.Types.ObjectId,
      ref: 'AcademicInstitution',
    },
    programmeOfferingId: {
      type: Schema.Types.ObjectId,
      ref: 'AcademicProgrammeOffering',
    },
    country: { type: String, required: true, trim: true, maxlength: 80 },
    institution: { type: String, required: true, trim: true, maxlength: 120 },
    institutionCategory: {
      type: String,
      enum: ['university', 'college', 'polytechnic', 'national_polytechnic', 'tvet', 'vocational', 'specialized', 'other'],
    },
    levelOfStudy: { type: String, required: true, trim: true, maxlength: 40 },
    yearOfStudy: { type: String, required: true, trim: true, maxlength: 30 },
    program: { type: String, required: true, trim: true, maxlength: 120 },
    mainUnits: { type: [unitSchema], default: [] },
    commonUnits: { type: [unitSchema], default: [] },
    otherUnits: { type: [unitSchema], default: [] },
    unitDetails: { type: [academicUnitDetailSchema], default: undefined },
    subjectCombinations: { type: [unitSchema], default: undefined },
    activeUnit: { type: String, required: true, trim: true, maxlength: 60 },
    shareCode: {
      type: String,
      required: true,
      uppercase: true,
      match: /^[A-F0-9]{16}$/,
      unique: true,
      index: true,
    },
  },
  { timestamps: true }
);

export const AcademicProfile = model<IAcademicProfile>(
  'AcademicProfile',
  academicProfileSchema
);
