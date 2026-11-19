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
  bio?: string;
  status: 'online' | 'offline' | 'away';
  lastSeen: Date;
  isVerified: boolean;
  onboardingComplete: boolean;
  authVersion: number;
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
    bio: {
      type: String,
      maxlength: 160,
      default: '',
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
    isVerified: {
      type: Boolean,
      default: false,
    },
    onboardingComplete: {
      type: Boolean,
      default: false,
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
