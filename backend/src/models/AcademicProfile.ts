import { Document, model, Schema, Types } from 'mongoose';

export interface IAcademicUnitDetail {
  category: 'mainUnits' | 'commonUnits' | 'otherUnits';
  unit: string;
  fullName?: string;
  code?: string;
}

export interface IAcademicPeriodArchive {
  periodKey: string;
  academicYear: string;
  yearOfStudy: string;
  semester: number;
  archivedAt: Date;
  mainUnits: string[];
  commonUnits: string[];
  otherUnits: string[];
  unitDetails?: IAcademicUnitDetail[];
}

export interface IAcademicProfile extends Document {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  institutionId?: Types.ObjectId;
  programmeOfferingId?: Types.ObjectId;
  catalogueInstitutionId?: Types.ObjectId;
  catalogueProgrammeId?: Types.ObjectId;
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
  academicHistory?: IAcademicPeriodArchive[];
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

const academicPeriodArchiveSchema = new Schema<IAcademicPeriodArchive>(
  {
    periodKey: { type: String, required: true, trim: true, maxlength: 64 },
    academicYear: { type: String, required: true, trim: true, maxlength: 9 },
    yearOfStudy: { type: String, required: true, trim: true, maxlength: 30 },
    semester: { type: Number, required: true, min: 1, max: 20 },
    archivedAt: { type: Date, required: true },
    mainUnits: { type: [unitSchema], default: [] },
    commonUnits: { type: [unitSchema], default: [] },
    otherUnits: { type: [unitSchema], default: [] },
    unitDetails: { type: [academicUnitDetailSchema], default: [] },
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
    // Set only when the student picked a suggestion; manual entries stay unlinked.
    catalogueInstitutionId: {
      type: Schema.Types.ObjectId,
      ref: 'AcademicInstitution',
    },
    catalogueProgrammeId: {
      type: Schema.Types.ObjectId,
      ref: 'AcademicProgramme',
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
    academicHistory: { type: [academicPeriodArchiveSchema], default: [] },
    subjectCombinations: { type: [unitSchema], default: undefined },
    // Empty is permitted only for system-managed semester rollover.
    activeUnit: { type: String, required: false, trim: true, maxlength: 60, default: '' },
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
