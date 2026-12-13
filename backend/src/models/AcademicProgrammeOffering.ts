import { Document, model, Schema, Types } from 'mongoose';

export interface IAcademicProgrammeMappingEvidence {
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

export interface IAcademicProgrammeOffering extends Document {
  _id: Types.ObjectId;
  institutionId: Types.ObjectId;
  programmeId: Types.ObjectId;
  localTitle: string;
  normalizedLocalTitle: string;
  localProgrammeCode?: string;
  qualification: {
    localLevel: string;
    frameworkName?: string;
    frameworkLevel?: string;
    countryCode: string;
  };
  programmeMapping: {
    status: 'unverified' | 'under_review' | 'verified' | 'rejected';
    evidence: IAcademicProgrammeMappingEvidence[];
    verifiedAt?: Date;
    verifiedBy?: Types.ObjectId;
  };
  durationYears?: number;
  status: 'active' | 'inactive' | 'discontinued';
  createdAt: Date;
  updatedAt: Date;
}

const programmeMappingEvidenceSchema =
  new Schema<IAcademicProgrammeMappingEvidence>(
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

const academicProgrammeOfferingSchema =
  new Schema<IAcademicProgrammeOffering>(
    {
      institutionId: {
        type: Schema.Types.ObjectId,
        ref: 'AcademicInstitution',
        required: true,
        index: true,
      },
      programmeId: {
        type: Schema.Types.ObjectId,
        ref: 'AcademicProgramme',
        required: true,
        index: true,
      },
      localTitle: {
        type: String,
        required: true,
        trim: true,
        maxlength: 180,
      },
      normalizedLocalTitle: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        maxlength: 180,
      },
      localProgrammeCode: {
        type: String,
        trim: true,
        maxlength: 60,
      },
      qualification: {
        localLevel: {
          type: String,
          required: true,
          trim: true,
          maxlength: 100,
        },
        frameworkName: {
          type: String,
          trim: true,
          maxlength: 160,
        },
        frameworkLevel: {
          type: String,
          trim: true,
          maxlength: 80,
        },
        countryCode: {
          type: String,
          required: true,
          trim: true,
          uppercase: true,
          match: /^[A-Z]{2}$/,
        },
      },
      programmeMapping: {
        status: {
          type: String,
          enum: ['unverified', 'under_review', 'verified', 'rejected'],
          default: 'unverified',
          required: true,
        },
        evidence: {
          type: [programmeMappingEvidenceSchema],
          default: [],
        },
        verifiedAt: Date,
        verifiedBy: {
          type: Schema.Types.ObjectId,
          ref: 'User',
        },
      },
      durationYears: {
        type: Number,
        min: 0.25,
        max: 20,
      },
      status: {
        type: String,
        enum: ['active', 'inactive', 'discontinued'],
        default: 'active',
        required: true,
      },
    },
    { timestamps: true }
  );

// A local programme offering can enter field-based discovery only after
// its relationship to the canonical programme has been verified.
academicProgrammeOfferingSchema.pre('validate', function () {
  if (this.programmeMapping?.status === 'verified') {
    if (!this.programmeMapping.verifiedAt) {
      this.invalidate(
        'programmeMapping.verifiedAt',
        'A verified programme mapping requires a verification date.'
      );
    }

    if (!this.programmeMapping.verifiedBy) {
      this.invalidate(
        'programmeMapping.verifiedBy',
        'A verified programme mapping requires a verifying administrator.'
      );
    }

    if (!this.programmeMapping.evidence?.length) {
      this.invalidate(
        'programmeMapping.evidence',
        'A verified programme mapping requires supporting evidence.'
      );
    }
  }
});

academicProgrammeOfferingSchema.index({
  institutionId: 1,
  programmeId: 1,
  status: 1,
});

academicProgrammeOfferingSchema.index({
  institutionId: 1,
  normalizedLocalTitle: 1,
});

academicProgrammeOfferingSchema.index({
  institutionId: 1,
  localProgrammeCode: 1,
});

export const AcademicProgrammeOffering =
  model<IAcademicProgrammeOffering>(
    'AcademicProgrammeOffering',
    academicProgrammeOfferingSchema
  );
