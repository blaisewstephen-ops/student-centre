import { Document, model, Schema, Types } from 'mongoose';

export interface IAcademicSubjectEvidence {
  evidenceType:
    | 'official_syllabus'
    | 'official_curriculum'
    | 'learning_outcomes'
    | 'accreditation'
    | 'academic_review'
    | 'other';
  sourceName: string;
  sourceUrl?: string;
  documentTitle?: string;
  notes?: string;
}

export interface IAcademicCourseUnit extends Document {
  _id: Types.ObjectId;
  institutionId: Types.ObjectId;
  programmeOfferingId: Types.ObjectId;
  localTitle: string;
  normalizedLocalTitle: string;
  localCode?: string;
  yearOfStudy?: string;
  semester?: string;
  academicYear?: string;
  globalSubjectId?: Types.ObjectId;
  equivalence: {
    status: 'unmapped' | 'under_review' | 'verified' | 'rejected';
    evidence: IAcademicSubjectEvidence[];
    verifiedAt?: Date;
    verifiedBy?: Types.ObjectId;
  };
  status: 'active' | 'inactive' | 'discontinued';
  createdAt: Date;
  updatedAt: Date;
}

const subjectEvidenceSchema =
  new Schema<IAcademicSubjectEvidence>(
    {
      evidenceType: {
        type: String,
        enum: [
          'official_syllabus',
          'official_curriculum',
          'learning_outcomes',
          'accreditation',
          'academic_review',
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

const academicCourseUnitSchema =
  new Schema<IAcademicCourseUnit>(
    {
      institutionId: {
        type: Schema.Types.ObjectId,
        ref: 'AcademicInstitution',
        required: true,
      },
      programmeOfferingId: {
        type: Schema.Types.ObjectId,
        ref: 'AcademicProgrammeOffering',
        required: true,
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
      localCode: {
        type: String,
        trim: true,
        maxlength: 60,
      },
      yearOfStudy: {
        type: String,
        trim: true,
        maxlength: 30,
      },
      semester: {
        type: String,
        trim: true,
        maxlength: 40,
      },
      academicYear: {
        type: String,
        trim: true,
        maxlength: 30,
      },
      globalSubjectId: {
        type: Schema.Types.ObjectId,
        ref: 'GlobalAcademicSubject',
      },
      equivalence: {
        status: {
          type: String,
          enum: ['unmapped', 'under_review', 'verified', 'rejected'],
          default: 'unmapped',
          required: true,
        },
        evidence: {
          type: [subjectEvidenceSchema],
          default: [],
        },
        verifiedAt: Date,
        verifiedBy: {
          type: Schema.Types.ObjectId,
          ref: 'User',
        },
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

// Subject equivalence is never feed-eligible unless all verification
// requirements are present on the saved course-unit document.
academicCourseUnitSchema.pre('validate', function () {
  if (this.equivalence?.status === 'verified') {
    if (!this.globalSubjectId) {
      this.invalidate(
        'globalSubjectId',
        'A verified subject equivalence requires a global subject.'
      );
    }

    if (!this.equivalence.verifiedAt) {
      this.invalidate(
        'equivalence.verifiedAt',
        'A verified subject equivalence requires a verification date.'
      );
    }

    if (!this.equivalence.verifiedBy) {
      this.invalidate(
        'equivalence.verifiedBy',
        'A verified subject equivalence requires a verifying administrator.'
      );
    }

    if (!this.equivalence.evidence?.length) {
      this.invalidate(
        'equivalence.evidence',
        'A verified subject equivalence requires supporting evidence.'
      );
    }
  }
});

academicCourseUnitSchema.index({
  programmeOfferingId: 1,
  yearOfStudy: 1,
  semester: 1,
  status: 1,
});

academicCourseUnitSchema.index({
  institutionId: 1,
  localCode: 1,
});

academicCourseUnitSchema.index({
  globalSubjectId: 1,
  'equivalence.status': 1,
  status: 1,
});

academicCourseUnitSchema.index({
  programmeOfferingId: 1,
  normalizedLocalTitle: 1,
});

export const AcademicCourseUnit = model<IAcademicCourseUnit>(
  'AcademicCourseUnit',
  academicCourseUnitSchema
);
