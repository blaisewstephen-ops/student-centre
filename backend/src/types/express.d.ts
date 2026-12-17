import { Types } from 'mongoose';

declare global {
  namespace Express {
    interface Request {
      user?: {
        userId: string;
        firebaseUid?: string;
      };
      firebase?: {
        uid: string;
        email?: string;
        emailVerified: boolean;
      };
    }
  }
}

export {};