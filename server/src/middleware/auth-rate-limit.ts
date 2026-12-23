import { PostgresRateLimitStore } from '../lib/postgres-rate-limit-store.js';
import {
  MemoryRateLimitStore,
  createRateLimiter,
  extractClientIp,
  extractHashedEmailFromBody,
  parsePositiveIntEnv,
  type RateLimitStore,
} from './rate-limit.js';

export const DEFAULT_AUTH_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_LOGIN_IP_MAX = 10;
export const DEFAULT_LOGIN_ACCOUNT_MAX = 5;
export const DEFAULT_FORGOT_PASSWORD_IP_MAX = 5;
export const DEFAULT_FORGOT_PASSWORD_EMAIL_MAX = 3;
export const DEFAULT_RESET_PASSWORD_IP_MAX = 5;

const defaultPostgresStore = new PostgresRateLimitStore();
const defaultMemoryStore = new MemoryRateLimitStore();

let customStore: RateLimitStore | null = null;
let customClock: (() => number) | null = null;

export function setAuthRateLimitStore(store: RateLimitStore): void {
  customStore = store;
}

export function resetAuthRateLimitStore(): void {
  customStore = null;
}

export function setAuthRateLimitClock(clock: () => number): void {
  customClock = clock;
}

export function resetAuthRateLimitClock(): void {
  customClock = null;
}

export function getAuthRateLimitStore(): RateLimitStore {
  if (customStore) {
    return customStore;
  }
  const configured = process.env.RATE_LIMIT_STORE?.trim().toLowerCase();
  if (configured === 'memory') {
    return defaultMemoryStore;
  }
  return defaultPostgresStore;
}

export async function clearAuthRateLimitBuckets(): Promise<void> {
  await getAuthRateLimitStore().reset();
}

function now(): number {
  return customClock ? customClock() : Date.now();
}

function getLoginWindowMs(): number {
  return parsePositiveIntEnv(
    process.env.AUTH_LOGIN_RATE_LIMIT_WINDOW_MS,
    DEFAULT_AUTH_RATE_LIMIT_WINDOW_MS,
    1_000,
  );
}

function getForgotPasswordWindowMs(): number {
  return parsePositiveIntEnv(
    process.env.AUTH_FORGOT_PASSWORD_RATE_LIMIT_WINDOW_MS,
    DEFAULT_AUTH_RATE_LIMIT_WINDOW_MS,
    1_000,
  );
}

function getResetPasswordWindowMs(): number {
  return parsePositiveIntEnv(
    process.env.AUTH_RESET_PASSWORD_RATE_LIMIT_WINDOW_MS,
    DEFAULT_AUTH_RATE_LIMIT_WINDOW_MS,
    1_000,
  );
}

export const loginRateLimiter = createRateLimiter({
  getStore: getAuthRateLimitStore,
  now,
  rules: [
    {
      name: 'login-ip',
      windowMs: getLoginWindowMs,
      max: () => parsePositiveIntEnv(process.env.AUTH_LOGIN_RATE_LIMIT_MAX, DEFAULT_LOGIN_IP_MAX),
      keyGenerator: (req) => `auth:login:ip:${extractClientIp(req)}`,
    },
    {
      name: 'login-ip-account',
      windowMs: getLoginWindowMs,
      max: () =>
        parsePositiveIntEnv(
          process.env.AUTH_LOGIN_ACCOUNT_RATE_LIMIT_MAX,
          DEFAULT_LOGIN_ACCOUNT_MAX,
        ),
      keyGenerator: (req) => {
        const emailHash = extractHashedEmailFromBody(req);
        if (!emailHash) return null;
        return `auth:login:ip-email:${extractClientIp(req)}:${emailHash}`;
      },
    },
  ],
});

export const forgotPasswordRateLimiter = createRateLimiter({
  getStore: getAuthRateLimitStore,
  now,
  rules: [
    {
      name: 'forgot-password-ip',
      windowMs: getForgotPasswordWindowMs,
      max: () =>
        parsePositiveIntEnv(
          process.env.AUTH_FORGOT_PASSWORD_RATE_LIMIT_MAX,
          DEFAULT_FORGOT_PASSWORD_IP_MAX,
        ),
      keyGenerator: (req) => `auth:forgot-password:ip:${extractClientIp(req)}`,
    },
    {
      name: 'forgot-password-email',
      windowMs: getForgotPasswordWindowMs,
      max: () =>
        parsePositiveIntEnv(
          process.env.AUTH_FORGOT_PASSWORD_EMAIL_RATE_LIMIT_MAX,
          DEFAULT_FORGOT_PASSWORD_EMAIL_MAX,
        ),
      keyGenerator: (req) => {
        const emailHash = extractHashedEmailFromBody(req);
        if (!emailHash) return null;
        return `auth:forgot-password:email:${emailHash}`;
      },
    },
  ],
});

export const resetPasswordRateLimiter = createRateLimiter({
  getStore: getAuthRateLimitStore,
  now,
  rules: [
    {
      name: 'reset-password-ip',
      windowMs: getResetPasswordWindowMs,
      max: () =>
        parsePositiveIntEnv(
          process.env.AUTH_RESET_PASSWORD_RATE_LIMIT_MAX,
          DEFAULT_RESET_PASSWORD_IP_MAX,
        ),
      keyGenerator: (req) => `auth:reset-password:ip:${extractClientIp(req)}`,
    },
  ],
});
