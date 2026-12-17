
import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { User } from '../models/User';
import { signToken } from '../utils/jwt';
import { toSafeUser } from '../utils/safe-user';
import {
  isValidEmail,
  isValidUsername,
  isValidPassword,
} from '../utils/validators';
import {
  createAndSendVerificationCode,
  verifyEmailAndActivateAccount,
} from '../services/email-verification.service';
import { createAndSendPasswordResetLink, consumePasswordReset } from '../services/password-reset.service';
import {
  createAndSendPasswordChangeCode,
  verifyPasswordChangeCode,
  consumePasswordChangeProof,
  isPasswordChangeProofValid,
} from '../services/password-change.service';
import { getFirebaseAdminAuth } from '../config/firebase';
import { isSameFirebasePassword } from '../services/firebase-password.service';

const SALT_ROUNDS = 12;

export async function register(req: Request, res: Response) {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const { username, email, password, displayName } = body;

    if (
      typeof username !== 'string' ||
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      typeof displayName !== 'string' ||
      !username.trim() ||
      !email.trim() ||
      !password ||
      !displayName.trim()
    ) {
      return res.status(400).json({ message: 'All fields are required' });
    }

    if (!isValidUsername(username.trim())) {
      return res.status(400).json({
        message: 'Username must be 3-30 characters, letters/numbers/underscores only',
      });
    }

    if (!isValidEmail(email.trim())) {
      return res.status(400).json({ message: 'Invalid email address' });
    }

    if (!isValidPassword(password)) {
      return res.status(400).json({
        message: 'Password must be at least 8 characters, include a letter and a number, and be no more than 72 bytes',
      });
    }

    if (displayName.trim().length > 50) {
      return res.status(400).json({ message: 'Display name must be 50 characters or fewer' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const normalizedUsername = username.trim().toLowerCase();

    const existingUser = await User.findOne({
      $or: [
        { email: normalizedEmail },
        { username: normalizedUsername },
      ],
    });

    if (existingUser) {
      return res.status(409).json({
        message: 'Username or email already in use',
      });
    }

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

    const user = await User.create({
      username: normalizedUsername,
      email: normalizedEmail,
      passwordHash,
      displayName: displayName.trim(),
    });

    try {
      await createAndSendVerificationCode(
        user._id.toString(),
        user.email
      );
    } catch (emailError) {
      console.error('[Auth] Verification email error:', emailError);

      return res.status(503).json({
        message: 'Account created, but verification email could not be sent. Please request a new code.',
        code: 'VERIFICATION_EMAIL_FAILED',
      });
    }

    return res.status(201).json({
      message: 'Registration successful. Please verify your email.',
      user: toSafeUser(user),
    });
  } catch (error) {
    console.error('[Auth] Register error:', error);

    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    ) {
      return res.status(409).json({
        message: 'Username or email already in use',
      });
    }

    return res.status(500).json({ message: 'Registration failed' });
  }
}

export async function verifyEmail(req: Request, res: Response) {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const code = typeof body.code === 'string' ? body.code.trim() : '';

    if (!isValidEmail(email) || !/^\d{6}$/.test(code)) {
      return res.status(400).json({
        message: 'A valid email address and six-digit code are required',
      });
    }

    const user = await User.findOne({ email });

    if (!user) {
      return res.status(400).json({
        message: 'Invalid or expired verification code',
      });
    }

    if (user.isVerified) {
      return res.status(409).json({
        message: 'Email is already verified',
        code: 'EMAIL_ALREADY_VERIFIED',
      });
    }

    const isVerified = await verifyEmailAndActivateAccount(
      user._id.toString(),
      code
    );

    if (!isVerified) {
      // Another request may have verified the address; never issue a token without the code.
      const latestUser = await User.findById(user._id).select('isVerified');

      if (latestUser?.isVerified) {
        return res.status(409).json({
          message: 'Email is already verified. Please sign in.',
          code: 'EMAIL_ALREADY_VERIFIED',
        });
      }

      return res.status(400).json({
        message: 'Invalid or expired verification code',
      });
    }

    const verifiedUser = await User.findById(user._id).select('+authVersion');
    if (!verifiedUser) {
      return res.status(404).json({ message: 'Account not found' });
    }

    const token = signToken({
      userId: verifiedUser._id.toString(),
      tokenVersion: verifiedUser.authVersion ?? 0,
    });

    return res.status(200).json({
      message: 'Email verified successfully.',
      token,
      user: toSafeUser(verifiedUser),
    });
  } catch (error) {
    console.error('[Auth] Verify email error:', error);
    return res.status(500).json({
      message: 'Email verification failed',
    });
  }
}

export async function resendVerification(req: Request, res: Response) {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';

    if (!isValidEmail(email)) {
      return res.status(400).json({
        message: 'A valid email address is required',
      });
    }

    const user = await User.findOne({ email });

    // Use the same response for unknown and already verified accounts.
    if (!user || user.isVerified) {
      return res.status(200).json({
        message: 'If the account requires verification, a new code will be sent.',
      });
    }

    await createAndSendVerificationCode(
      user._id.toString(),
      user.email
    );

    return res.status(200).json({
      message: 'A new verification code has been sent.',
    });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === 'VERIFICATION_RESEND_COOLDOWN'
    ) {
      return res.status(429).json({
        message: 'Please wait before requesting another verification code.',
      });
    }

    console.error('[Auth] Resend verification error:', error);

    return res.status(503).json({
      message: 'Unable to send a verification code at this time.',
    });
  }
}

export async function login(req: Request, res: Response) {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const { emailOrUsername, password } = body;

    if (typeof emailOrUsername !== 'string' || typeof password !== 'string' || !password) {
      return res.status(400).json({
        message: 'Email/username and password are required',
      });
    }

    const identifier = String(emailOrUsername).trim().toLowerCase();

    const user = await User.findOne({
      $or: [{ email: identifier }, { username: identifier }],
    }).select('+passwordHash +authVersion');

    if (!user || !user.passwordHash) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);

    if (!isMatch) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    if (!user.isVerified) {
      return res.status(403).json({
        message: 'Please verify your email before logging in.',
        code: 'EMAIL_NOT_VERIFIED',
        email: user.email,
      });
    }

    user.status = 'online';
    user.lastSeen = new Date();
    await user.save();

    const token = signToken({
      userId: user._id.toString(),
      tokenVersion: user.authVersion ?? 0,
    });

    return res.status(200).json({
      token,
      user: toSafeUser(user),
    });
  } catch (error) {
    console.error('[Auth] Login error:', error);
    return res.status(500).json({ message: 'Login failed' });
  }
}

export async function getMe(req: Request, res: Response) {
  try {
    const user = await User.findById(req.user?.userId).select(
      'username email displayName avatarUrl coverImageUrl bio quote preferences status lastSeen isVerified onboardingComplete'
    );

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    return res.status(200).json({ user: toSafeUser(user) });
  } catch (error) {
    console.error('[Auth] GetMe error:', error);
    return res.status(500).json({ message: 'Failed to fetch user' });
  }
}



function isAllowedPasswordChangeEmail(email: string): boolean {
  return /^[^\s@]+@(gmail\.com|yahoo\.com|outlook\.com)$/i.test(email);
}

function isStrongPasswordChangePassword(password: string): boolean {
  return (
    password.length >= 8 &&
    Buffer.byteLength(password, 'utf8') <= 72 &&
    /[A-Za-z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^A-Za-z0-9\s]/.test(password)
  );
}

export async function requestPasswordChangeCode(req: Request, res: Response) {
  try {
    const user = await User.findById(req.user?.userId).select('_id email isVerified');

    if (!user || !user.isVerified) {
      return res.status(403).json({ message: 'A verified account is required.' });
    }

    const email = user.email.trim().toLowerCase();

    if (!isAllowedPasswordChangeEmail(email)) {
      return res.status(400).json({
        message: 'Password verification is currently supported for Gmail, Yahoo, and Outlook addresses.',
        code: 'UNSUPPORTED_EMAIL_PROVIDER',
      });
    }

    await createAndSendPasswordChangeCode(user._id.toString(), email);

    return res.status(200).json({
      message: 'A verification code has been sent to your account email address.',
      expiryMinutes: 10,
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'PASSWORD_CHANGE_CODE_COOLDOWN') {
      return res.status(429).json({
        message: 'Please wait before requesting another verification code.',
        code: 'PASSWORD_CHANGE_CODE_COOLDOWN',
      });
    }

    console.error('[Auth] Password-change code request error:', error);
    return res.status(503).json({
      message: 'Unable to send a password verification code right now.',
    });
  }
}

export async function verifyPasswordChangeCodeHandler(req: Request, res: Response) {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const code = typeof body.code === 'string' ? body.code.trim() : '';

    if (!/^\d{6}$/.test(code)) {
      return res.status(400).json({
        message: 'Enter the six-digit verification code.',
      });
    }

    const proof = await verifyPasswordChangeCode(req.user!.userId, code);

    if (!proof) {
      return res.status(400).json({
        message: 'The verification code is invalid, expired, or has already been used.',
        code: 'INVALID_PASSWORD_CHANGE_CODE',
      });
    }

    return res.status(200).json({
      message: 'Verification successful.',
      proof,
      proofExpiryMinutes: 5,
    });
  } catch (error) {
    console.error('[Auth] Password-change code verification error:', error);
    return res.status(503).json({
      message: 'Unable to verify the code right now.',
    });
  }
}

export async function verifyCurrentPasswordAuthenticated(
  req: Request,
  res: Response
) {
  try {
    const currentPassword =
      typeof req.body?.currentPassword === 'string'
        ? req.body.currentPassword
        : '';

    if (!currentPassword) {
      return res.status(400).json({
        message: 'Enter your current password.',
        code: 'CURRENT_PASSWORD_REQUIRED',
      });
    }

    const user = await User.findById(req.user?.userId).select(
      '+passwordHash +firebaseUid email isVerified'
    );

    if (!user || !user.isVerified) {
      return res.status(404).json({ message: 'Verified account not found.' });
    }

    if (user.firebaseUid) {
      return res.status(400).json({
        message: 'Use Firebase reauthentication for this account.',
        code: 'FIREBASE_REAUTHENTICATION_REQUIRED',
      });
    }

    if (!user.passwordHash) {
      return res.status(400).json({
        message: 'Use the email verification code to confirm this account.',
        code: 'PASSWORD_CHANGE_VERIFICATION_REQUIRED',
      });
    }

    const valid = await bcrypt.compare(currentPassword, user.passwordHash);

    if (!valid) {
      return res.status(401).json({
        message: 'The current password is incorrect.',
        code: 'INCORRECT_CURRENT_PASSWORD',
      });
    }

    return res.status(200).json({ verified: true });
  } catch (error) {
    console.error('[Auth] Current password verification error:', error);
    return res.status(503).json({
      message: 'Unable to verify your password right now.',
    });
  }
}

export async function updatePasswordAuthenticated(req: Request, res: Response) {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const currentPassword =
      typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword =
      typeof body.newPassword === 'string' ? body.newPassword : '';
    const proof = typeof body.proof === 'string' ? body.proof : '';

    if (!isStrongPasswordChangePassword(newPassword)) {
      return res.status(400).json({
        message: 'New password must be at least 8 characters and include a letter, a number, and a symbol. It must not exceed 72 bytes.',
        code: 'INVALID_NEW_PASSWORD',
      });
    }

    const user = await User.findById(req.user?.userId).select(
      '+passwordHash +firebaseUid +authVersion email isVerified'
    );

    if (!user || !user.isVerified) {
      return res.status(404).json({ message: 'Verified account not found.' });
    }

    if (user.firebaseUid) {
      // Firebase accounts require a valid server-issued email-code proof.
      if (!proof) {
        return res.status(400).json({
          message: 'Verify your account using the email code before updating this password.',
          code: 'PASSWORD_CHANGE_VERIFICATION_REQUIRED',
        });
      }

      const proofValid = await isPasswordChangeProofValid(
        user._id.toString(),
        proof
      );

      if (!proofValid) {
        return res.status(400).json({
          message: 'Your verification has expired or has already been used. Please verify again.',
          code: 'INVALID_PASSWORD_CHANGE_PROOF',
        });
      }

      // Compare against Firebase before consuming the proof or changing
      // the password. An unchanged-password response leaves the proof usable.
      const sameFirebasePassword = await isSameFirebasePassword(
        user.firebaseUid,
        user.email,
        newPassword
      );

      if (sameFirebasePassword) {
        return res.status(400).json({
          message: 'Your new password must be different from your current password.',
          code: 'PASSWORD_UNCHANGED',
        });
      }

      const proofConsumed = await consumePasswordChangeProof(
        user._id.toString(),
        proof
      );

      if (!proofConsumed) {
        return res.status(400).json({
          message: 'Your verification has expired or has already been used. Please verify again.',
          code: 'INVALID_PASSWORD_CHANGE_PROOF',
        });
      }

      try {
        const firebaseAuth = getFirebaseAdminAuth();
        await firebaseAuth.updateUser(user.firebaseUid, { password: newPassword });
        await firebaseAuth.revokeRefreshTokens(user.firebaseUid);
      } catch (firebaseError) {
        console.error('[Auth] Firebase password update error:', firebaseError);
        return res.status(503).json({
          message: 'Unable to update the password right now. Please verify again and retry.',
        });
      }

      return res.status(200).json({
        message: 'Password updated successfully. Please sign in again.',
        requiresSignIn: true,
      });
    }

    if (!user.passwordHash) {
      return res.status(400).json({
        message: 'This account cannot use the current-password verification method. Request an email verification code instead.',
        code: 'PASSWORD_CHANGE_VERIFICATION_REQUIRED',
      });
    }

    const samePassword = await bcrypt.compare(newPassword, user.passwordHash);

    if (samePassword) {
      return res.status(400).json({
        message: 'Your new password must be different from your current password.',
        code: 'PASSWORD_UNCHANGED',
      });
    }

    let verifiedByCurrentPassword = false;

    if (currentPassword) {
      verifiedByCurrentPassword = await bcrypt.compare(
        currentPassword,
        user.passwordHash
      );

      if (!verifiedByCurrentPassword) {
        return res.status(401).json({
          message: 'The current password is incorrect.',
          code: 'INCORRECT_CURRENT_PASSWORD',
        });
      }
    } else if (!proof) {
      return res.status(400).json({
        message: 'Enter your current password or verify your account using an email code.',
        code: 'PASSWORD_CHANGE_VERIFICATION_REQUIRED',
      });
    }

    if (!verifiedByCurrentPassword) {
      const proofConsumed = await consumePasswordChangeProof(
        user._id.toString(),
        proof
      );

      if (!proofConsumed) {
        return res.status(400).json({
          message: 'Your verification has expired or has already been used. Please verify again.',
          code: 'INVALID_PASSWORD_CHANGE_PROOF',
        });
      }
    }

    const passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);

    await User.updateOne(
      { _id: user._id },
      {
        $set: { passwordHash },
        $inc: { authVersion: 1 },
      }
    );

    return res.status(200).json({
      message: 'Password updated successfully. Please sign in again.',
      requiresSignIn: true,
    });
  } catch (error) {
    console.error('[Auth] Authenticated password update error:', error);
    return res.status(500).json({
      message: 'Unable to update the password right now.',
    });
  }
}

export async function requestPasswordReset(req: Request, res: Response) {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!isValidEmail(email)) {
      return res.status(400).json({ message: 'Enter a valid email address.' });
    }

    const user = await User.findOne({ email, isVerified: true }).select('_id email');
    if (user) {
      try {
        await createAndSendPasswordResetLink(user._id.toString(), user.email);
      } catch (error) {
        if (!(error instanceof Error && error.message === 'PASSWORD_RESET_COOLDOWN')) {
          console.error('[Auth] Password reset request failed:', error);
        }
      }
    }

    return res.status(200).json({
      message: 'If an eligible account exists for that email, a reset link has been sent.',
    });
  } catch (error) {
    console.error('[Auth] Password reset request error:', error);
    return res.status(503).json({ message: 'Password reset is temporarily unavailable.' });
  }
}

export async function resetPassword(req: Request, res: Response) {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (!token || !isValidPassword(newPassword)) {
      return res.status(400).json({
        message: 'Use a valid reset link and a password with at least 8 characters, a letter, a number, and no more than 72 bytes.',
      });
    }

    const changed = await consumePasswordReset(token, newPassword);
    if (!changed) {
      return res.status(400).json({
        message: 'This reset link is invalid or expired. Request a new one.',
      });
    }

    return res.status(200).json({
      message: 'Password updated. Please sign in with your new password.',
    });
  } catch (error) {
    console.error('[Auth] Password reset completion error:', error);
    return res.status(500).json({ message: 'Unable to reset the password right now.' });
  }
}
