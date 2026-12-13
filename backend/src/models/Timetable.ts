import { Document, model, Schema, Types } from 'mongoose';

export type TimetableScope = 'personal' | 'unit';
export type TimetableKind = 'class' | 'study' | 'exam';

export interface ITimetableEntry {
  _id?: Types.ObjectId;
  title: string;
  dayOfWeek?: number;
  examDate?: string;
  startTime: string;
  endTime?: string;
  durationMinutes?: number;
  venue?: string;
  host?: string;
}

export interface ITimetableDurationException {
  courseUnit: string;
  durationMinutes: number;
}

export interface ITimetable extends Document {
  title: string;
  scope: TimetableScope;
  kind: TimetableKind;
  examStartDate?: string;
  institution?: string;
  institutionKey?: string;
  courseUnit?: string;
  courseUnitKey?: string;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  timezone: string;
  lessonDurationMinutes: number;
  durationExceptions: ITimetableDurationException[];
  entries: ITimetableEntry[];
  reminderOffsets: number[];
  isArchived: boolean;
  eventSyncPending: boolean;
  eventSyncLeaseUntil?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const timetableEntrySchema = new Schema<ITimetableEntry>(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    dayOfWeek: { type: Number, min: 0, max: 6 },
    examDate: {
      type: String,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    startTime: {
      type: String,
      required: true,
      match: /^([01]\d|2[0-3]):[0-5]\d$/,
    },
    endTime: {
      type: String,
      match: /^([01]\d|2[0-3]):[0-5]\d$/,
    },
    durationMinutes: {
      type: Number,
      min: 1,
      max: 1440,
      validate: {
        validator: (value: number) => Number.isInteger(value),
        message: 'Lesson duration must be a whole number of minutes.',
      },
    },
    venue: { type: String, trim: true, maxlength: 200 },
    host: { type: String, trim: true, maxlength: 120 },
  },
  { _id: true }
);

const timetableSchema = new Schema<ITimetable>(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    kind: { type: String, enum: ['class', 'study', 'exam'], default: 'class', required: true, index: true },
    examStartDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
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
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    timezone: { type: String, required: true, default: 'Africa/Nairobi' },
    lessonDurationMinutes: {
      type: Number,
      required: true,
      default: 180,
      min: 1,
      max: 1440,
      validate: {
        validator: (value: number) => Number.isInteger(value),
        message: 'Lesson duration must be a whole number of minutes.',
      },
    },
    durationExceptions: {
      type: [{
        _id: false,
        courseUnit: { type: String, required: true, trim: true, maxlength: 120 },
        durationMinutes: {
          type: Number,
          required: true,
          min: 1,
          max: 1440,
          validate: {
            validator: (value: number) => Number.isInteger(value),
            message: 'Lesson duration must be a whole number of minutes.',
          },
        },
      }],
      default: [],
      validate: {
        validator: (values: ITimetableDurationException[]) => values.length <= 200,
        message: 'A timetable cannot contain more than 200 duration exceptions.',
      },
    },
    entries: {
      type: [timetableEntrySchema],
      default: [],
      validate: {
        validator: (entries: ITimetableEntry[]) => entries.length <= 200,
        message: 'A timetable cannot contain more than 200 entries.',
      },
    },
    reminderOffsets: {
      type: [Number],
      default: [15],
      validate: {
        validator: (values: number[]) =>
          values.every((value) => [0, 5, 15, 30].includes(value)),
        message: 'Reminder offsets must be 0, 5, 15 or 30 minutes.',
      },
    },
    isArchived: { type: Boolean, default: false, index: true },
    eventSyncPending: {
      type: Boolean,
      default: false,
      index: true,
    },
    eventSyncLeaseUntil: {
      type: Date,
      default: undefined,
    },
  },
  { timestamps: true }
);

timetableSchema.index({
  scope: 1,
  institutionKey: 1,
  courseUnitKey: 1,
  isArchived: 1,
});

timetableSchema.index({ createdBy: 1, scope: 1, isArchived: 1 });

export const Timetable = model<ITimetable>('Timetable', timetableSchema);
