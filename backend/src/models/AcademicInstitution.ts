import { Document, model, Schema, Types } from 'mongoose';

export interface IAcademicInstitution extends Document {
  _id: Types.ObjectId;
  name: string;
  normalizedName: string;
  identityKey?: string;
  countryCode: string;
  institutionCategory?:
    | 'university'
    | 'college'
    | 'polytechnic'
    | 'national_polytechnic'
    | 'tvet'
    | 'vocational'
    | 'specialized'
    | 'other';
  institutionType:
    | 'university'
    | 'college'
    | 'technical'
    | 'school'
    | 'other';
  aliases: string[];
  status: 'active' | 'inactive' | 'merged';
  source: 'catalogue' | 'student_submission';
  submissionCount: number;
  mergedInto?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const academicInstitutionSchema = new Schema<IAcademicInstitution>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 180,
    },
    normalizedName: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 180,
    },
    identityKey: {
      type: String,
      trim: true,
      maxlength: 180,
    },
    countryCode: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      match: /^[A-Z]{2}$/,
    },
    institutionCategory: {
      type: String,
      enum: [
        'university',
        'college',
        'polytechnic',
        'national_polytechnic',
        'tvet',
        'vocational',
        'specialized',
        'other',
      ],
    },
    institutionType: {
      type: String,
      enum: ['university', 'college', 'technical', 'school', 'other'],
      required: true,
    },
    aliases: {
      type: [{ type: String, trim: true, maxlength: 180 }],
      default: [],
    },
    status: {
      type: String,
      enum: ['active', 'inactive', 'merged'],
      default: 'active',
      required: true,
    },
    source: {
      type: String,
      enum: ['catalogue', 'student_submission'],
      default: 'catalogue',
    },
    // Distinct students who submitted this identity (see AcademicInstitutionSubmission).
    submissionCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    mergedInto: {
      type: Schema.Types.ObjectId,
      ref: 'AcademicInstitution',
    },
  },
  { timestamps: true }
);

// Identity = country + category + normalised name key. Enforced by the database
// so concurrent submissions can never create duplicates.
academicInstitutionSchema.index(
  { countryCode: 1, institutionCategory: 1, identityKey: 1 },
  { unique: true, partialFilterExpression: { identityKey: { $type: 'string' } } }
);

academicInstitutionSchema.index({ countryCode: 1, status: 1 });
academicInstitutionSchema.index({ countryCode: 1, institutionCategory: 1, status: 1 });
academicInstitutionSchema.index({ aliases: 1, countryCode: 1 });

export const AcademicInstitution = model<IAcademicInstitution>(
  'AcademicInstitution',
  academicInstitutionSchema
);
