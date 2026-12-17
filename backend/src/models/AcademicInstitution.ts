import { Document, model, Schema, Types } from 'mongoose';

export interface IAcademicInstitution extends Document {
  _id: Types.ObjectId;
  name: string;
  normalizedName: string;
  countryCode: string;
  institutionType:
    | 'university'
    | 'college'
    | 'technical'
    | 'school'
    | 'other';
  aliases: string[];
  status: 'active' | 'inactive' | 'merged';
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
    countryCode: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      match: /^[A-Z]{2}$/,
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
    mergedInto: {
      type: Schema.Types.ObjectId,
      ref: 'AcademicInstitution',
    },
  },
  { timestamps: true }
);

academicInstitutionSchema.index(
  { countryCode: 1, normalizedName: 1 },
  { unique: true }
);

academicInstitutionSchema.index({ countryCode: 1, status: 1 });

academicInstitutionSchema.index({ aliases: 1, countryCode: 1 });

export const AcademicInstitution = model<IAcademicInstitution>(
  'AcademicInstitution',
  academicInstitutionSchema
);
