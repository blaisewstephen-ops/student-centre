import { Document, model, Schema, Types } from 'mongoose';

export type AcademicDateSource = 'student' | 'borrowed' | 'consensus';

export interface IAcademicDateAudit {
  field: 'currentSemesterEndDate' | 'nextSemesterStartDate' | 'academicYearStartDate';
  previousDate?: string;
  replacementDate: string;
  reason: string;
  updatedAt: Date;
}

export interface IAcademicCalendar extends Document {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  timezone: string;
  courseDurationYears: number;
  courseDurationMonths: number;
  currentAcademicYear: string;
  semestersPerYear: number;
  semesterStatus: 'active' | 'holiday';
  currentSemester?: number;
  lastCompletedSemester?: number;
  currentSemesterEndDate?: string;
  nextSemesterStartDate?: string;
  currentSemesterEndDateSource?: AcademicDateSource;
  nextSemesterStartDateSource?: AcademicDateSource;
  academicYearStartDate?: string;
  academicYearStartDateSource?: AcademicDateSource;
  currentSemesterEndCycleKey?: string;
  nextSemesterStartCycleKey?: string;
  academicYearStartCycleKey?: string;
  dateHistory: {
    field: 'currentSemesterEndDate' | 'nextSemesterStartDate' | 'academicYearStartDate';
    cycleKey: string;
    date: string;
    source?: AcademicDateSource;
    yearOfStudy?: string;
    isFinalSemester?: boolean;
    archivedAt: Date;
  }[];
  dateAudit: IAcademicDateAudit[];
  createdAt: Date;
  updatedAt: Date;
}

const dateAuditSchema = new Schema<IAcademicDateAudit>(
  {
    field: {
      type: String,
      enum: ['currentSemesterEndDate', 'nextSemesterStartDate', 'academicYearStartDate'],
      required: true,
    },
    previousDate: { type: String },
    replacementDate: { type: String, required: true },
    reason: { type: String, required: true, maxlength: 300 },
    updatedAt: { type: Date, required: true },
  },
  { _id: false }
);

const dateHistorySchema = new Schema(
  {
    field: {
      type: String,
      enum: ['currentSemesterEndDate', 'nextSemesterStartDate', 'academicYearStartDate'],
      required: true,
    },
    cycleKey: { type: String, required: true },
    date: { type: String, required: true, match: /^\\d{4}-\\d{2}-\\d{2}$/ },
    source: {
      type: String,
      enum: ['student', 'borrowed', 'consensus'],
    },
    yearOfStudy: { type: String, trim: true, maxlength: 30 },
    isFinalSemester: { type: Boolean },
    archivedAt: { type: Date, required: true },
  },
  { _id: false }
);

const academicCalendarSchema = new Schema<IAcademicCalendar>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    timezone: {
      type: String,
      required: true,
      default: 'Africa/Nairobi',
      maxlength: 100,
    },
    courseDurationYears: {
      type: Number,
      required: true,
      min: 0,
      max: 20,
    },
    courseDurationMonths: {
      type: Number,
      required: true,
      min: 0,
      max: 11,
    },
    currentAcademicYear: {
      type: String,
      required: true,
      trim: true,
      match: /^\d{4}\/\d{4}$/,
    },
    semestersPerYear: {
      type: Number,
      required: true,
      min: 1,
      max: 4,
    },
    semesterStatus: {
      type: String,
      enum: ['active', 'holiday'],
      required: true,
    },
    currentSemester: { type: Number, min: 1, max: 4 },
    lastCompletedSemester: { type: Number, min: 1, max: 4 },
    currentSemesterEndDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    nextSemesterStartDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    currentSemesterEndDateSource: {
      type: String,
      enum: ['student', 'borrowed', 'consensus'],
    },
    nextSemesterStartDateSource: {
      type: String,
      enum: ['student', 'borrowed', 'consensus'],
    },
    academicYearStartDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    academicYearStartDateSource: {
      type: String,
      enum: ['student', 'borrowed', 'consensus'],
    },
    currentSemesterEndCycleKey: { type: String, maxlength: 30 },
    nextSemesterStartCycleKey: { type: String, maxlength: 30 },
    academicYearStartCycleKey: { type: String, maxlength: 30 },
    dateHistory: { type: [dateHistorySchema], default: [] },
    dateAudit: { type: [dateAuditSchema], default: [] },
  },
  { timestamps: true }
);

export const AcademicCalendar = model<IAcademicCalendar>(
  'AcademicCalendar',
  academicCalendarSchema
);
