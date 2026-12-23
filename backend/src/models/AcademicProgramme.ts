import { Document, model, Schema, Types } from 'mongoose';

export interface IAcademicProgrammeEvidence {
  evidenceType:
    | 'official_curriculum'
    | 'official_catalogue'
    | 'accreditation'
    | 'government_source'
    | 'other';
  sourceName: string;
  sourceUrl?: string;
  documentTitle?: string;
  notes?: string;
}

export interface IAcademicProgramme extends Document {
  _id: Types.ObjectId;
  canonicalName: string;
  normalizedName: string;
  primaryFieldId?: Types.ObjectId;
  secondaryFieldIds: Types.ObjectId[];
  fieldMappingStatus:
    | 'unverified'
    | 'under_review'
    | 'verified'
    | 'rejected';
  fieldMappingEvidence: IAcademicProgrammeEvidence[];
  verifiedAt?: Date;
  verifiedBy?: Types.ObjectId;
  identityKey?: string;
  source?: 'catalogue' | 'student_submission';
  status: 'active' | 'inactive';
  createdAt: Date;
  updatedAt: Date;
}

const evidenceSchema = new Schema<IAcademicProgrammeEvidence>(
  {
    evidenceType: {
      type: String,
      enum: [
        'official_curriculum',
        'official_catalogue',
        'accreditation',
        'government_source',
        'other',
      ],
      required: true,
    },
    sourceName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 180,
    },
    sourceUrl: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
    documentTitle: {
      type: String,
      trim: true,
      maxlength: 240,
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
  },
  { _id: false }
);

const academicProgrammeSchema = new Schema<IAcademicProgramme>(
  {
    canonicalName: {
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
    primaryFieldId: {
      type: Schema.Types.ObjectId,
      ref: 'AcademicField',
    },
    secondaryFieldIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'AcademicField' }],
      default: [],
    },
    fieldMappingStatus: {
      type: String,
      enum: ['unverified', 'under_review', 'verified', 'rejected'],
      default: 'unverified',
      required: true,
    },
    fieldMappingEvidence: {
      type: [evidenceSchema],
      default: [],
    },
    verifiedAt: Date,
    verifiedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
      required: true,
    },
    identityKey: { type: String, trim: true, maxlength: 180 },
    source: {
      type: String,
      enum: ['catalogue', 'student_submission'],
      default: 'catalogue',
    },
  },
  { timestamps: true }
);

// Programme names are not globally unique: institutions may use
// identical names for academically different programmes.
academicProgrammeSchema.index({ normalizedName: 1, status: 1 });

// A verified field mapping must have a field, evidence, verifier and date.
academicProgrammeSchema.pre('validate', function () {
  if (this.fieldMappingStatus === 'verified') {
    if (!this.primaryFieldId) {
      this.invalidate(
        'primaryFieldId',
        'A verified field mapping requires a primary field.'
      );
    }

    if (!this.verifiedAt) {
      this.invalidate(
        'verifiedAt',
        'A verified field mapping requires a verification date.'
      );
    }

    if (!this.verifiedBy) {
      this.invalidate(
        'verifiedBy',
        'A verified field mapping requires a verifying administrator.'
      );
    }

    if (!this.fieldMappingEvidence?.length) {
      this.invalidate(
        'fieldMappingEvidence',
        'A verified field mapping requires supporting evidence.'
      );
    }
  }
});

academicProgrammeSchema.index({
  primaryFieldId: 1,
  fieldMappingStatus: 1,
  status: 1,
});

academicProgrammeSchema.index({
  fieldMappingStatus: 1,
  status: 1,
});

academicProgrammeSchema.index({ identityKey: 1, status: 1 });

// One student-submitted entry per identity; race-safe via the database.
academicProgrammeSchema.index(
  { identityKey: 1 },
  { unique: true, partialFilterExpression: { source: 'student_submission' } }
);

export const AcademicProgramme = model<IAcademicProgramme>(
  'AcademicProgramme',
  academicProgrammeSchema
);
