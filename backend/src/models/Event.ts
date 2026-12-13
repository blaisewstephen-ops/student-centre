import { Document, model, Schema, Types } from 'mongoose';

export type EventScope = 'personal' | 'unit';

export interface IEvent extends Document {
  title: string;
  description?: string;
  thumbnailUrl?: string;
  thumbnailPublicId?: string;
  scope: EventScope;
  institution?: string;
  institutionKey?: string;
  courseUnit?: string;
  courseUnitKey?: string;
  createdBy: Types.ObjectId;
  timetableId?: Types.ObjectId;
  timetableEntryId?: Types.ObjectId;
  timetableOccurrenceKey?: string;
  host: string;
  venue?: string;
  isVideoConference: boolean;
  endedNotifiedAt?: Date;
  conferenceClosedAt?: Date;
  startAt: Date;
  endAt?: Date;
  timezone: string;
  consultants: Types.ObjectId[];
  reminderOffsets: number[];
  status: 'active' | 'cancelled' | 'expired';
  createdAt: Date;
  updatedAt: Date;
}

const eventSchema = new Schema<IEvent>(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 2000 },
    thumbnailUrl: { type: String, trim: true, maxlength: 1000 },
    thumbnailPublicId: { type: String, trim: true, maxlength: 300 },
    scope: {
      type: String,
      enum: ['personal', 'unit'],
      required: true,
      index: true,
    },
    institution: { type: String, trim: true, maxlength: 120 },
    institutionKey: { type: String, index: true },
    courseUnit: { type: String, trim: true, maxlength: 60 },
    courseUnitKey: { type: String, index: true },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    timetableId: {
      type: Schema.Types.ObjectId,
      ref: 'Timetable',
    },
    timetableEntryId: {
      type: Schema.Types.ObjectId,
    },
    timetableOccurrenceKey: {
      type: String,
      trim: true,
      maxlength: 100,
    },
    host: { type: String, required: true, trim: true, maxlength: 120 },
    venue: { type: String, trim: true, maxlength: 200 },
    isVideoConference: { type: Boolean, default: false, index: true },
    endedNotifiedAt: { type: Date },
    conferenceClosedAt: { type: Date, index: true },
    startAt: { type: Date, required: true, index: true },
    endAt: { type: Date },
    timezone: { type: String, required: true, default: 'Africa/Nairobi' },
    consultants: [{
      type: Schema.Types.ObjectId,
      ref: 'User',
    }],
    reminderOffsets: {
      type: [Number],
      default: [15],
      validate: {
        validator: (values: number[]) =>
          values.every((value) => [0, 5, 15, 30].includes(value)),
        message: 'Reminder offsets must be 0, 5, 15 or 30 minutes.',
      },
    },
    status: {
      type: String,
      enum: ['active', 'cancelled', 'expired'],
      default: 'active',
      index: true,
    },
  },
  { timestamps: true }
);

eventSchema.index({
  scope: 1,
  institutionKey: 1,
  courseUnitKey: 1,
  startAt: 1,
});

eventSchema.index({ createdBy: 1, scope: 1, startAt: 1 });

// Only timetable-generated Events have this key. Manual Events remain unaffected.
eventSchema.index(
  { timetableOccurrenceKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      timetableOccurrenceKey: { $type: 'string' },
    },
  }
);

export const Event = model<IEvent>('Event', eventSchema);
