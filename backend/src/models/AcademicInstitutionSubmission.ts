import { Document, model, Schema, Types } from 'mongoose';

export interface IAcademicInstitutionSubmission extends Document {
  institutionId: Types.ObjectId;
  user: Types.ObjectId;
  createdAt: Date;
}

const schema = new Schema<IAcademicInstitutionSubmission>({
  institutionId: { type: Schema.Types.ObjectId, ref: 'AcademicInstitution', required: true },
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  createdAt: { type: Date, default: Date.now },
});

// One row per distinct student per institution: this is what makes the count
// atomic and prevents a single student inflating it.
schema.index({ institutionId: 1, user: 1 }, { unique: true });
schema.index({ user: 1 });

export const AcademicInstitutionSubmission = model<IAcademicInstitutionSubmission>(
  'AcademicInstitutionSubmission',
  schema
);
