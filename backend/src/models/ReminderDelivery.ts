import { Document, model, Schema, Types } from 'mongoose';

export type ReminderSourceType = 'event' | 'timetable';

export type ReminderDeliveryStatus =
  | 'pending'
  | 'processing'
  | 'sent'
  | 'failed';

export interface IReminderDelivery extends Document {
  recipient: Types.ObjectId;
  sourceType: ReminderSourceType;
  sourceId: Types.ObjectId;
  occurrenceKey: string;
  offsetMinutes: number;
  scheduledFor: Date;
  status: ReminderDeliveryStatus;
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

const reminderDeliverySchema = new Schema<IReminderDelivery>(
  {
    recipient: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    sourceType: {
      type: String,
      enum: ['event', 'timetable'],
      required: true,
    },
    sourceId: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    occurrenceKey: {
      type: String,
      required: true,
      maxlength: 100,
    },
    offsetMinutes: {
      type: Number,
      required: true,
      enum: [0, 5, 15, 30],
    },
    scheduledFor: { type: Date, required: true },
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

// One delivery record per recipient, source occurrence and reminder offset.
reminderDeliverySchema.index(
  {
    recipient: 1,
    sourceType: 1,
    sourceId: 1,
    occurrenceKey: 1,
    offsetMinutes: 1,
  },
  { unique: true }
);

reminderDeliverySchema.index({ status: 1, scheduledFor: 1 });
reminderDeliverySchema.index({ status: 1, leaseUntil: 1 });

export const ReminderDelivery = model<IReminderDelivery>(
  'ReminderDelivery',
  reminderDeliverySchema
);
