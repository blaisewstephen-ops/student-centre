import { Document, model, Schema, Types } from 'mongoose';

export type AcademicCalendarTaskType =
  | 'semester_start_7d'
  | 'semester_start_3d'
  | 'semester_start_day'
  | 'semester_end_7d'
  | 'semester_end_3d'
  | 'semester_end_day'
  | 'semester_follow_up'
  | 'consensus_check';

export type AcademicCalendarDeliveryStatus =
  | 'pending'
  | 'processing'
  | 'sent'
  | 'failed';

export interface IAcademicCalendarDelivery extends Document {
  recipient: Types.ObjectId;
  calendar: Types.ObjectId;
  taskType: AcademicCalendarTaskType;
  targetField:
    | 'currentSemesterEndDate'
    | 'nextSemesterStartDate'
    | 'academicYearStartDate';
  targetDate: string;
  scheduledFor: Date;
  dedupeKey: string;
  status: AcademicCalendarDeliveryStatus;
  attempts: number;
  leaseUntil?: Date;
  sentAt?: Date;
  lastError?: string;
  notificationCreatedAt?: Date;
  pushCompletedAt?: Date;
  pushOutcome?: 'accepted' | 'no_tokens';
  pushAttempts: number;
  pushLastError?: string;
  createdAt: Date;
  updatedAt: Date;
}

const academicCalendarDeliverySchema =
  new Schema<IAcademicCalendarDelivery>(
    {
      recipient: {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true,
      },
      calendar: {
        type: Schema.Types.ObjectId,
        ref: 'AcademicCalendar',
        required: true,
      },
      taskType: {
        type: String,
        enum: [
          'semester_start_7d',
          'semester_start_3d',
          'semester_start_day',
          'semester_end_7d',
          'semester_end_3d',
          'semester_end_day',
          'semester_follow_up',
          'consensus_check',
        ],
        required: true,
      },
      targetField: {
        type: String,
        enum: [
          'currentSemesterEndDate',
          'nextSemesterStartDate',
          'academicYearStartDate',
        ],
        required: true,
      },
      targetDate: {
        type: String,
        required: true,
        match: /^\d{4}-\d{2}-\d{2}$/,
      },
      scheduledFor: { type: Date, required: true },
      dedupeKey: { type: String, required: true, unique: true },
      status: {
        type: String,
        enum: ['pending', 'processing', 'sent', 'failed'],
        default: 'pending',
        required: true,
      },
      attempts: { type: Number, default: 0, min: 0 },
      leaseUntil: { type: Date },
      sentAt: { type: Date },
      lastError: { type: String, maxlength: 500 },
      notificationCreatedAt: { type: Date },
      pushCompletedAt: { type: Date },
      pushOutcome: {
        type: String,
        enum: ['accepted', 'no_tokens'],
      },
      pushAttempts: { type: Number, default: 0, min: 0 },
      pushLastError: { type: String, maxlength: 500 },
    },
    { timestamps: true }
  );

academicCalendarDeliverySchema.index({
  status: 1,
  scheduledFor: 1,
});

academicCalendarDeliverySchema.index({
  status: 1,
  leaseUntil: 1,
});

export const AcademicCalendarDelivery =
  model<IAcademicCalendarDelivery>(
    'AcademicCalendarDelivery',
    academicCalendarDeliverySchema
  );
