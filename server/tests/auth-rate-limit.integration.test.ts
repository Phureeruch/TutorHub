import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import bcrypt from 'bcrypt';
import { config } from 'dotenv';

config();

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key';

const configuredUrl = process.env.DATABASE_URL;
if (!configuredUrl) throw new Error('DATABASE_URL is not configured');

const databaseUrl = new URL(configuredUrl);
if (!['/tutorhub', '/tutorhub_test'].includes(databaseUrl.pathname)) {
  throw new Error('Unexpected database name. Test execution stopped.');
}
databaseUrl.pathname = '/tutorhub_test';
process.env.DATABASE_URL = databaseUrl.toString();

const { prisma } = await import('../src/lib/prisma.js');
const { PostgresRateLimitStore } = await import('../src/lib/postgres-rate-limit-store.js');
const { app } = await import('../src/server.js');
const { setMailer, resetMailer } = await import('../src/lib/mailer.js');
const { RATE_LIMIT_EXCEEDED_MESSAGE } = await import('../src/middleware/rate-limit.js');
const {
  clearAuthRateLimitBuckets,
  resetAuthRateLimitClock,
  resetAuthRateLimitStore,
  setAuthRateLimitClock,
} = await import('../src/middleware/auth-rate-limit.js');

const originalEnv = { ...process.env };
let server: ReturnType<typeof app.listen>;
let baseUrl = '';
let virtualNowMs = 1_700_000_000_000;
const userIds: number[] = [];
let sentEmails: Array<{ to: string; resetUrl: string; expiresInMinutes: number }> = [];

function extractToken(resetUrl: string | undefined): string {
  assert.ok(resetUrl, 'Expected resetUrl to be present');
  const token = new URL(resetUrl).searchParams.get('resetToken');
  assert.ok(token, 'Expected resetToken query param');
  return token;
}

async function createTestUser(password = 'correctPassword123') {
  const email = `ratelimit-${randomUUID()}@tutorhub.dev`;
  const hashedPassword = await bcrypt.hash(password, 4);
  const user = await prisma.user.create({
    data: {
      email,
      password: hashedPassword,
      name: 'Rate Limit Test User',
      role: 'STUDENT',
      isEmailVerified: true,
    },
  });
  userIds.push(user.id);
  return { user, email, password };
}

before(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

beforeEach(async () => {
  virtualNowMs = 1_700_000_000_000;
  setAuthRateLimitClock(() => virtualNowMs);
  sentEmails = [];
  setMailer({
    async sendPasswordResetEmail(payload) {
      sentEmails.push(payload);
    },
  });
  await clearAuthRateLimitBuckets();
});

afterEach(async () => {
  resetMailer();
  resetAuthRateLimitClock();
  resetAuthRateLimitStore();
  process.env = { ...originalEnv };
  await prisma.rateLimitBucket.deleteMany();
  if (userIds.length) {
    await prisma.passwordResetToken.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    userIds.length = 0;
  }
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  await prisma.$disconnect();
});

describe('Authentication & Password-Reset Rate Limiting (Issue #72)', () => {
  it('enforces configurable limits on POST /api/auth/login and recovers via virtual clock without real-time waiting', async () => {
    process.env.AUTH_LOGIN_RATE_LIMIT_WINDOW_MS = '60000';
    process.env.AUTH_LOGIN_ACCOUNT_RATE_LIMIT_MAX = '3';
    process.env.AUTH_LOGIN_RATE_LIMIT_MAX = '5';

    const { email, password } = await createTestUser();

    // 3 failed attempts below/at the account limit return 401 (allowed through rate limiter)
    for (let i = 1; i <= 3; i += 1) {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: 'wrongPassword!' }),
      });
      assert.equal(res.status, 401);
      assert.equal(res.headers.get('ratelimit-limit'), '3');
      assert.equal(res.headers.get('ratelimit-remaining'), String(3 - i));
    }

    // 4th attempt exceeds limit -> 429 even if password is now correct
    const blockedRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(blockedRes.status, 429);
    assert.equal(blockedRes.headers.get('ratelimit-remaining'), '0');
    assert.equal(blockedRes.headers.get('retry-after'), '60');
    assert.deepEqual(await blockedRes.json(), { message: RATE_LIMIT_EXCEEDED_MESSAGE });

    // Verify PostgreSQL bucket keys never contain plaintext email
    const buckets = await prisma.rateLimitBucket.findMany();
    assert.equal(buckets.length > 0, true);
    for (const bucket of buckets) {
      assert.equal(bucket.key.includes(email), false);
    }

    // Advance virtual clock past the 60s window with zero real-time sleeping
    virtualNowMs += 60_001;
    const recoveredRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(recoveredRes.status, 200);
  });

  it('enforces configurable limits on POST /api/auth/forgot-password without leaking account existence', async () => {
    process.env.AUTH_FORGOT_PASSWORD_RATE_LIMIT_WINDOW_MS = '120000';
    process.env.AUTH_FORGOT_PASSWORD_EMAIL_RATE_LIMIT_MAX = '2';
    process.env.AUTH_FORGOT_PASSWORD_RATE_LIMIT_MAX = '4';

    const { email } = await createTestUser();

    for (let i = 0; i < 2; i += 1) {
      const res = await fetch(`${baseUrl}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      assert.equal(res.status, 200);
    }
    assert.equal(sentEmails.length, 2);

    // 3rd request for the same email returns 429 and does NOT dispatch another email
    const overEmailLimit = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const overKnownBody = await overEmailLimit.json();
    assert.equal(overEmailLimit.status, 429);
    assert.deepEqual(overKnownBody, { message: RATE_LIMIT_EXCEEDED_MESSAGE });
    assert.equal(sentEmails.length, 2);

    // Request #4 on a non-existent email hits IP count=4 (still allowed -> 200), then #5 hits IP limit -> identical 429
    const unknownAllowed = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: `unknown-${randomUUID()}@tutorhub.dev` }),
    });
    assert.equal(unknownAllowed.status, 200);

    const overIpLimit = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: `unknown2-${randomUUID()}@tutorhub.dev` }),
    });
    assert.equal(overIpLimit.status, 429);
    assert.deepEqual(await overIpLimit.json(), overKnownBody);
  });

  it('enforces configurable limits on POST /api/auth/reset-password and protects valid tokens while throttled', async () => {
    process.env.AUTH_RESET_PASSWORD_RATE_LIMIT_WINDOW_MS = '90000';
    process.env.AUTH_RESET_PASSWORD_RATE_LIMIT_MAX = '2';

    const { email } = await createTestUser();
    await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const validToken = extractToken(sentEmails[0]?.resetUrl);

    // 2 invalid guesses allowed through limiter (rejected with 400)
    for (let i = 0; i < 2; i += 1) {
      const guessRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: `guessed-token-${i}`, newPassword: 'newPassword123' }),
      });
      assert.equal(guessRes.status, 400);
    }

    // 3rd attempt is blocked with 429 BEFORE token consumption runs
    const throttledRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: validToken, newPassword: 'newPassword123' }),
    });
    assert.equal(throttledRes.status, 429);
    assert.deepEqual(await throttledRes.json(), { message: RATE_LIMIT_EXCEEDED_MESSAGE });

    // Advance virtual clock past window -> valid token still works
    virtualNowMs += 90_001;
    const successRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: validToken, newPassword: 'newPassword123' }),
    });
    assert.equal(successRes.status, 200);
  });

  it('shares rate-limit counters consistently across separate PostgresRateLimitStore instances', async () => {
    const instanceA = new PostgresRateLimitStore(prisma);
    const instanceB = new PostgresRateLimitStore(prisma);
    const key = `auth:login:ip:198.51.100.77`;
    const windowMs = 60_000;

    const hit1 = await instanceA.consume(key, windowMs, virtualNowMs);
    const hit2 = await instanceB.consume(key, windowMs, virtualNowMs + 100);
    const hit3 = await instanceA.consume(key, windowMs, virtualNowMs + 200);

    assert.equal(hit1.count, 1);
    assert.equal(hit2.count, 2);
    assert.equal(hit3.count, 3);
    assert.equal(hit1.expiresAtMs, hit2.expiresAtMs);
    assert.equal(hit2.expiresAtMs, hit3.expiresAtMs);
  });
});
