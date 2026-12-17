import { Document, model, Schema, Types } from 'mongoose';

export type LecturerAssignmentStatus =
  | 'pending'
  | 'verified'
  | 'rejected';

export interface ILecturerAssignment extends Document {
  lecturer: Types.ObjectId;
  institution: string;
  institutionKey: string;
  unit: string;
  unitKey: string;
  status: LecturerAssignmentStatus;
  requestedBy?: Types.ObjectId;
  verifiedBy?: Types.ObjectId;
  verifiedAt?: Date;
  rejectionReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const lecturerAssignmentSchema = new Schema<ILecturerAssignment>(
  {
    lecturer: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    institution: { type: String, required: true, trim: true, maxlength: 120 },
    institutionKey: { type: String, required: true },
    unit: { type: String, required: true, trim: true, maxlength: 60 },
    unitKey: { type: String, required: true },
    status: {
      type: String,
      enum: ['pending', 'verified', 'rejected'],
      default: 'pending',
      required: true,
    },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedAt: { type: Date },
    rejectionReason: { type: String, maxlength: 500 },
  },
  { timestamps: true }
);

lecturerAssignmentSchema.index(
  { lecturer: 1, institutionKey: 1, unitKey: 1 },
  { unique: true }
);

lecturerAssignmentSchema.index({
  institutionKey: 1,
  unitKey: 1,
  status: 1,
});

export const LecturerAssignment = model<ILecturerAssignment>(
  'LecturerAssignment',
  lecturerAssignmentSchema
);
