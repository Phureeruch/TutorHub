import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { getMailer } from '../lib/mailer.js';
import { prisma } from '../lib/prisma.js';
import {
  generatePasswordResetToken,
  getResetTokenTtlMinutes,
  hashPasswordResetToken,
} from '../utils/password-reset-token.js';

const SALT_ROUNDS = 12;
const TOKEN_EXPIRES_IN = '8h';
const MAX_EMAIL_LENGTH = 254;
export const FORGOT_PASSWORD_GENERIC_MESSAGE =
  'If an account with that email exists, a password reset link has been sent.';
const INVALID_RESET_TOKEN_MESSAGE = 'Invalid or expired password reset token.';

export class AuthError extends Error {
  constructor(
    message: string,
    public statusCode: number,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;

  if (!secret) {
    throw new Error('JWT_SECRET is not configured.');
  }

  return secret;
}

function createToken(userId: number, role: string): string {
  return jwt.sign(
    {
      role,
    },
    getJwtSecret(),
    {
      subject: String(userId),
      expiresIn: TOKEN_EXPIRES_IN,
    } satisfies jwt.SignOptions,
  );
}

const publicUserSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  isEmailVerified: true,
  isApproved: true,
  createdAt: true,
  updatedAt: true,
} as const;

function toPublicUser(user: {
  id: number;
  email: string;
  name: string;
  role: 'STUDENT' | 'TUTOR' | 'ADMIN';
  isEmailVerified: boolean;
  isApproved: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    isEmailVerified: user.isEmailVerified,
    isApproved: user.isApproved,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export async function registerStudent(input: {
  email: string;
  password: string;
  name: string;
}) {
  const email = normalizeEmail(input.email);
  const name = input.name.trim();

  if (!name) {
    throw new AuthError('Enter your name.', 400);
  }

  if (!isValidEmail(email)) {
    throw new AuthError('Enter a valid email address.', 400);
  }

  if (input.password.length < 8) {
    throw new AuthError('Password must be at least 8 characters.', 400);
  }

  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });

  if (existingUser) {
    throw new AuthError('An account with this email already exists.', 409);
  }

  const hashedPassword = await bcrypt.hash(input.password, SALT_ROUNDS);

  try {
    const user = await prisma.user.create({
      data: {
        email,
        password: hashedPassword,
        name,
        role: 'STUDENT',
        isEmailVerified: false,
        isApproved: false,
      },
      select: publicUserSelect,
    });

    const publicUser = toPublicUser(user);

    return {
      message: 'Registration successful. Please verify your email.',
      userId: user.id,
      token: createToken(user.id, user.role),
      user: publicUser,
    };
  } catch (error) {
    // Also handle duplicate emails created concurrently.
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'P2002'
    ) {
      throw new AuthError('An account with this email already exists.', 409);
    }

    throw error;
  }
}

export async function login(input: {
  email: string;
  password: string;
}) {
  const email = normalizeEmail(input.email);

  const user = await prisma.user.findUnique({
    where: { email },
  });

  if (!user || !(await bcrypt.compare(input.password, user.password))) {
    throw new AuthError('Email or password is incorrect.', 401);
  }

  return {
    token: createToken(user.id, user.role),
    user: toPublicUser(user),
  };
}

export async function verifyEmail(userId: number) {
  const existing = await prisma.user.findUnique({
    where: { id: userId },
    select: publicUserSelect,
  });

  if (!existing) {
    throw new AuthError('User not found.', 404);
  }

  if (existing.isEmailVerified) {
    return {
      message: 'Email is already verified.',
      isEmailVerified: true,
      user: toPublicUser(existing),
    };
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: { isEmailVerified: true },
    select: publicUserSelect,
  });

  return {
    message: 'Email verified successfully.',
    isEmailVerified: true,
    user: toPublicUser(updated),
  };
}

function getAppBaseUrl(): string {
  const configured = process.env.APP_BASE_URL?.trim() || 'http://localhost:5173';
  return configured.replace(/\/+$/, '');
}

function isValidEmail(email: string): boolean {
  if (!email || email.length > MAX_EMAIL_LENGTH || /\s/.test(email)) {
    return false;
  }
  const atIndex = email.indexOf('@');
  if (atIndex <= 0 || atIndex !== email.lastIndexOf('@')) {
    return false;
  }
  const domain = email.slice(atIndex + 1);
  const dotIndex = domain.lastIndexOf('.');
  return dotIndex > 0 && dotIndex < domain.length - 1;
}

export async function requestPasswordReset(input: { email: string }) {
  const email = normalizeEmail(input.email);

  if (!isValidEmail(email)) {
    throw new AuthError('Enter a valid email address.', 400);
  }

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true },
  });

  if (user) {
    const now = new Date();
    const ttlMinutes = getResetTokenTtlMinutes();
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000);
    const rawToken = generatePasswordResetToken();
    const tokenHash = hashPasswordResetToken(rawToken);

    const createdToken = await prisma.$transaction(async (tx) => {
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      });

      return tx.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt,
        },
        select: { id: true },
      });
    });

    const resetUrl = `${getAppBaseUrl()}/login?resetToken=${encodeURIComponent(rawToken)}`;

    try {
      await getMailer().sendPasswordResetEmail({
        to: user.email,
        resetUrl,
        expiresInMinutes: ttlMinutes,
      });
    } catch {
      await prisma.passwordResetToken.updateMany({
        where: { id: createdToken.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (process.env.NODE_ENV !== 'test') {
        console.error('Failed to deliver password reset email.');
      }
    }
  }

  return {
    message: FORGOT_PASSWORD_GENERIC_MESSAGE,
  };
}

export async function resetPassword(input: {
  token: string;
  newPassword: string;
}) {
  const rawToken = input.token.trim();

  if (!rawToken) {
    throw new AuthError(INVALID_RESET_TOKEN_MESSAGE, 400);
  }

  if (input.newPassword.length < 8) {
    throw new AuthError('Password must be at least 8 characters.', 400);
  }

  const tokenHash = hashPasswordResetToken(rawToken);
  const hashedPassword = await bcrypt.hash(input.newPassword, SALT_ROUNDS);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    // Atomically claim the token so concurrent replay requests cannot both succeed.
    const claimed = await tx.passwordResetToken.updateMany({
      where: {
        tokenHash,
        usedAt: null,
        expiresAt: { gt: now },
      },
      data: { usedAt: now },
    });

    if (claimed.count !== 1) {
      throw new AuthError(INVALID_RESET_TOKEN_MESSAGE, 400);
    }

    const record = await tx.passwordResetToken.findUnique({
      where: { tokenHash },
      select: { userId: true },
    });

    if (!record) {
      throw new AuthError(INVALID_RESET_TOKEN_MESSAGE, 400);
    }

    await tx.user.update({
      where: { id: record.userId },
      data: { password: hashedPassword },
    });

    await tx.passwordResetToken.updateMany({
      where: { userId: record.userId, usedAt: null },
      data: { usedAt: now },
    });
  });

  return {
    message: 'Password has been reset successfully.',
  };
}

export async function getCurrentUser(userId: number) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: publicUserSelect,
  });

  if (!user) {
    throw new AuthError('User not found.', 404);
  }

  return { user: toPublicUser(user) };
}
