import crypto from 'node:crypto';

export const DEFAULT_RESET_TOKEN_TTL_MINUTES = 15;
export const MIN_RESET_TOKEN_TTL_MINUTES = 1;
export const MAX_RESET_TOKEN_TTL_MINUTES = 60;
const RESET_TOKEN_BYTES = 32;

/**
 * Generates a cryptographically random, URL-safe password reset token (256 bits).
 */
export function generatePasswordResetToken(): string {
  return crypto.randomBytes(RESET_TOKEN_BYTES).toString('base64url');
}

/**
 * Computes a SHA-256 hex digest of a raw reset token for safe database storage.
 * Raw tokens must never be persisted or logged.
 */
export function hashPasswordResetToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

/**
 * Resolves the configured password reset token TTL in minutes, clamped to [1, 60].
 */
export function getResetTokenTtlMinutes(rawEnvValue = process.env.PASSWORD_RESET_TOKEN_TTL_MINUTES): number {
  if (!rawEnvValue) {
    return DEFAULT_RESET_TOKEN_TTL_MINUTES;
  }

  const parsed = Number(rawEnvValue);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_RESET_TOKEN_TTL_MINUTES;
  }

  const rounded = Math.floor(parsed);
  if (rounded < MIN_RESET_TOKEN_TTL_MINUTES) {
    return MIN_RESET_TOKEN_TTL_MINUTES;
  }
  if (rounded > MAX_RESET_TOKEN_TTL_MINUTES) {
    return MAX_RESET_TOKEN_TTL_MINUTES;
  }

  return rounded;
}
