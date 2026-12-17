import { Document, model, Schema, Types } from 'mongoose';

export interface IAcademicSubjectAlias extends Document {
  _id: Types.ObjectId;
  globalSubjectId: Types.ObjectId;
  alias: string;
  normalizedAlias: string;
  aliasType:
    | 'local_title'
    | 'abbreviation'
    | 'local_code'
    | 'historical_title'
    | 'translated_title';
  countryCode?: string;
  institutionId?: Types.ObjectId;
  programmeOfferingId?: Types.ObjectId;
  languageCode?: string;
  createdAt: Date;
  updatedAt: Date;
}

const academicSubjectAliasSchema =
  new Schema<IAcademicSubjectAlias>(
    {
      globalSubjectId: {
        type: Schema.Types.ObjectId,
        ref: 'GlobalAcademicSubject',
        required: true,
      },
      alias: {
        type: String,
        required: true,
        trim: true,
        maxlength: 180,
      },
      normalizedAlias: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        maxlength: 180,
      },
      aliasType: {
        type: String,
        enum: [
          'local_title',
          'abbreviation',
          'local_code',
          'historical_title',
          'translated_title',
        ],
        required: true,
      },
      countryCode: {
        type: String,
        trim: true,
        uppercase: true,
        match: /^[A-Z]{2}$/,
      },
      institutionId: {
        type: Schema.Types.ObjectId,
        ref: 'AcademicInstitution',
      },
      programmeOfferingId: {
        type: Schema.Types.ObjectId,
        ref: 'AcademicProgrammeOffering',
      },
      languageCode: {
        type: String,
        trim: true,
        lowercase: true,
        maxlength: 20,
      },
    },
    { timestamps: true }
  );

academicSubjectAliasSchema.index({
  normalizedAlias: 1,
  countryCode: 1,
  institutionId: 1,
});

academicSubjectAliasSchema.index({
  globalSubjectId: 1,
  normalizedAlias: 1,
});

academicSubjectAliasSchema.index({
  programmeOfferingId: 1,
  normalizedAlias: 1,
});

export const AcademicSubjectAlias = model<IAcademicSubjectAlias>(
  'AcademicSubjectAlias',
  academicSubjectAliasSchema
);
