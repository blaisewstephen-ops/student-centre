import { Schema, model, Document, Types } from 'mongoose';

export interface IUser extends Document {
  _id: Types.ObjectId;
  username: string;
  email: string;
  passwordHash?: string;
  firebaseUid?: string;
  legacyAuth?: boolean;
  authMigratedAt?: Date;
  displayName: string;
  avatarUrl?: string;
  coverImageUrl?: string;
  avatarStorageKey?: string;
  coverStorageKey?: string;
  pendingAvatarStorageKey?: string;
  pendingAvatarMimeType?: string;
  pendingAvatarFileSize?: number;
  pendingAvatarExpiresAt?: Date;
  pendingCoverStorageKey?: string;
  pendingCoverMimeType?: string;
  pendingCoverFileSize?: number;
  pendingCoverExpiresAt?: Date;
  bio?: string;
  quote?: string;
  preferences?: {
    favoriteBooks: string[];
    academicAssociations: string[];
    technologyInterests: string[];
  };
  status: 'online' | 'offline' | 'away';
  lastSeen: Date;
  deletionRequestedAt?: Date;
  mfaEnabled?: boolean;
  mfaVerifiedAuthTimes?: number[];
  deletionScheduledFor?: Date;
  deletionReminder7Sent?: boolean;
  deletionReminder1Sent?: boolean;
  isVerified: boolean;
  onboardingComplete: boolean;
  authVersion: number;
  mutedUsers: Types.ObjectId[];
  pushTokens: string[];
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    username: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      minlength: 3,
      maxlength: 30,
      
    },
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      
    },
    passwordHash: {
      type: String,
      required: false, // Firebase-only accounts never have a bcrypt hash
      select: false, // never returned by default queries
    },
    firebaseUid: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
      select: false, // internal identity mapping; never return by default
    },
    legacyAuth: {
      type: Boolean,
      select: false,
    },
    authMigratedAt: {
      type: Date,
      select: false,
    },
    displayName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 50,
    },
    avatarUrl: {
      type: String,
      default: '',
    },
    coverImageUrl: {
      type: String,
      default: '',
    },
    avatarStorageKey: { type: String, select: false },
    coverStorageKey: { type: String, select: false },
    pendingAvatarStorageKey: { type: String, select: false },
    pendingAvatarMimeType: { type: String, select: false },
    pendingAvatarFileSize: { type: Number, select: false },
    pendingAvatarExpiresAt: { type: Date, select: false },
    pendingCoverStorageKey: { type: String, select: false },
    pendingCoverMimeType: { type: String, select: false },
    pendingCoverFileSize: { type: Number, select: false },
    pendingCoverExpiresAt: { type: Date, select: false },
    bio: {
      type: String,
      maxlength: 160,
      default: '',
    },
    quote: {
      type: String,
      trim: true,
      maxlength: 180,
      default: '',
    },
    preferences: {
      favoriteBooks: {
        type: [String],
        default: [],
      },
      academicAssociations: {
        type: [String],
        default: [],
      },
      technologyInterests: {
        type: [String],
        default: [],
      },
    },
    status: {
      type: String,
      enum: ['online', 'offline', 'away'],
      default: 'offline',
    },
    lastSeen: {
      type: Date,
      default: Date.now,
    },
    mfaEnabled: { type: Boolean, default: false },
    mfaVerifiedAuthTimes: { type: [Number], default: [] },
    deletionRequestedAt: { type: Date, select: false },
    deletionScheduledFor: { type: Date, select: false, index: true },
    deletionReminder7Sent: { type: Boolean, select: false, default: false },
    deletionReminder1Sent: { type: Boolean, select: false, default: false },
    isVerified: {
      type: Boolean,
      default: false,
    },
    onboardingComplete: {
      type: Boolean,
      default: false,
    },
    mutedUsers: {
      type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
      default: [],
    },
    pushTokens: {
      type: [String],
      default: [],
    },
    authVersion: {
      type: Number,
      default: 0,
      min: 0,
      select: false,
    },
  },
  { timestamps: true }
);

export const User = model<IUser>('User', userSchema);
