import { Schema, model, Document, Types } from 'mongoose';

export interface IPasskey {
  credentialId: string;
  publicKey: string; // base64url
  counter: number;
  transports?: string[];
  name: string;
  createdAt: Date;
  lastUsedAt?: Date;
}

export interface IBackupCode {
  hash: string;
  usedAt?: Date;
}

export interface IUserMfa extends Document {
  userId: Types.ObjectId;
  totp?: {
    secretEnc?: string;
    confirmedAt?: Date;
    pendingSecretEnc?: string;
    lastCounter?: number;
  };
  recoveryEmail?: string;
  recoveryEmailVerifiedAt?: Date;
  pendingRecoveryEmail?: string;
  emailCodeHash?: string;
  emailCodePurpose?: 'enrol' | 'login';
  emailCodeExpiresAt?: Date;
  emailCodeSentAt?: Date;
  emailCodeAttempts?: number;
  passkeys: IPasskey[];
  backupCodes: IBackupCode[];
  challenge?: { value: string; purpose: 'register' | 'login'; expiresAt: Date };
  failedAttempts: number;
  lockedUntil?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const passkeySchema = new Schema(
  {
    credentialId: { type: String, required: true },
    publicKey: { type: String, required: true },
    counter: { type: Number, default: 0 },
    transports: { type: [String], default: undefined },
    name: { type: String, default: 'Passkey', maxlength: 60 },
    createdAt: { type: Date, default: Date.now },
    lastUsedAt: { type: Date },
  },
  { _id: false }
);

const userMfaSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    totp: {
      secretEnc: { type: String },
      confirmedAt: { type: Date },
      pendingSecretEnc: { type: String },
      lastCounter: { type: Number },
    },
    recoveryEmail: { type: String, lowercase: true, trim: true },
    recoveryEmailVerifiedAt: { type: Date },
    pendingRecoveryEmail: { type: String, lowercase: true, trim: true },
    emailCodeHash: { type: String },
    emailCodePurpose: { type: String, enum: ['enrol', 'login'] },
    emailCodeExpiresAt: { type: Date },
    emailCodeSentAt: { type: Date },
    emailCodeAttempts: { type: Number, default: 0 },
    passkeys: { type: [passkeySchema], default: [] },
    backupCodes: {
      type: [new Schema({ hash: { type: String, required: true }, usedAt: { type: Date } }, { _id: false })],
      default: [],
    },
    challenge: {
      value: { type: String },
      purpose: { type: String, enum: ['register', 'login'] },
      expiresAt: { type: Date },
    },
    failedAttempts: { type: Number, default: 0 },
    lockedUntil: { type: Date },
  },
  { timestamps: true }
);

export const UserMfa = model<IUserMfa>('UserMfa', userMfaSchema);
