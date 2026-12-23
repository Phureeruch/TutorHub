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
const { app } = await import('../src/server.js');
const { setMailer, resetMailer } = await import('../src/lib/mailer.js');
const { hashPasswordResetToken } = await import('../src/utils/password-reset-token.js');
const { FORGOT_PASSWORD_GENERIC_MESSAGE } = await import('../src/services/auth.service.js');

let server: ReturnType<typeof app.listen>;
let baseUrl = '';
const userIds: number[] = [];
let sentEmails: Array<{ to: string; resetUrl: string; expiresInMinutes: number }> = [];

function extractToken(resetUrl: string | undefined): string {
  assert.ok(resetUrl, 'Expected resetUrl to be present');
  const parsed = new URL(resetUrl);
  const token = parsed.searchParams.get('resetToken');
  assert.ok(token, 'Expected resetToken query param in resetUrl');
  return token;
}

async function createTestUser(password = 'initialPass123') {
  const email = `reset-test-${randomUUID()}@tutorhub.dev`;
  const hashedPassword = await bcrypt.hash(password, 10);
  const user = await prisma.user.create({
    data: {
      email,
      password: hashedPassword,
      name: 'Reset Test User',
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

beforeEach(() => {
  sentEmails = [];
  setMailer({
    async sendPasswordResetEmail(payload) {
      sentEmails.push(payload);
    },
  });
});

afterEach(async () => {
  resetMailer();
  await prisma.rateLimitBucket.deleteMany();
  if (userIds.length) {
    await prisma.passwordResetToken.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: userIds } },
    });
    userIds.length = 0;
  }
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  await prisma.$disconnect();
});

describe('Password reset flow (Issue #1)', () => {
  it('rejects email + newPassword alone without a verified token', async () => {
    const { user, email, password } = await createTestUser();

    const res = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, newPassword: 'hackedPassword99' }),
    });

    assert.equal(res.status, 400);

    const updated = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    assert.equal(await bcrypt.compare(password, updated.password), true);
    assert.equal(await bcrypt.compare('hackedPassword99', updated.password), false);
  });

  it('returns the same generic response for existing and unknown emails without exposing tokens', async () => {
    const { email } = await createTestUser();

    const knownRes = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const knownBody = await knownRes.json();

    const unknownRes = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: `nobody-${randomUUID()}@tutorhub.dev` }),
    });
    const unknownBody = await unknownRes.json();

    assert.equal(knownRes.status, 200);
    assert.equal(unknownRes.status, 200);
    assert.deepEqual(knownBody, { message: FORGOT_PASSWORD_GENERIC_MESSAGE });
    assert.deepEqual(unknownBody, { message: FORGOT_PASSWORD_GENERIC_MESSAGE });
    assert.equal(sentEmails.length, 1);

    const rawToken = extractToken(sentEmails[0]?.resetUrl);
    assert.equal(JSON.stringify(knownBody).includes(rawToken), false);
  });

  it('stores only the SHA-256 hash of the token and accepts a valid token once', async () => {
    const { user, email, password } = await createTestUser();

    await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });

    assert.equal(sentEmails.length, 1);
    const rawToken = extractToken(sentEmails[0]?.resetUrl);
    const expectedHash = hashPasswordResetToken(rawToken);

    const storedTokens = await prisma.passwordResetToken.findMany({
      where: { userId: user.id },
    });
    assert.equal(storedTokens.length, 1);
    const storedToken = storedTokens[0];
    assert.ok(storedToken);
    assert.equal(storedToken.tokenHash, expectedHash);
    assert.notEqual(storedToken.tokenHash, rawToken);
    assert.equal(storedToken.usedAt, null);

    // First reset succeeds
    const resetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: rawToken, newPassword: 'newSecurePassword1!' }),
    });
    assert.equal(resetRes.status, 200);

    // Old password fails, new password succeeds
    const updated = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    assert.equal(await bcrypt.compare(password, updated.password), false);
    assert.equal(await bcrypt.compare('newSecurePassword1!', updated.password), true);

    // Replayed token is rejected
    const replayRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: rawToken, newPassword: 'anotherPassword2!' }),
    });
    assert.equal(replayRes.status, 400);
  });

  it('consumes tokens atomically under concurrent replay requests', async () => {
    const { email } = await createTestUser();

    await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });

    const rawToken = extractToken(sentEmails[0]?.resetUrl);

    const [resA, resB] = await Promise.all([
      fetch(`${baseUrl}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: rawToken, newPassword: 'concurrentPassA1!' }),
      }),
      fetch(`${baseUrl}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: rawToken, newPassword: 'concurrentPassB2!' }),
      }),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 400]);
  });

  it('rejects invalid and expired tokens with the same error', async () => {
    const { user } = await createTestUser();
    const expiredRawToken = 'expired-token-value-1234567890';
    await prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: hashPasswordResetToken(expiredRawToken),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const invalidRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'completely-invalid-token', newPassword: 'newPassword123' }),
    });
    const invalidBody = await invalidRes.json();

    const expiredRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: expiredRawToken, newPassword: 'newPassword123' }),
    });
    const expiredBody = await expiredRes.json();

    assert.equal(invalidRes.status, 400);
    assert.equal(expiredRes.status, 400);
    assert.deepEqual(invalidBody, expiredBody);
  });

  it('invalidates previous unused tokens when a new reset is requested', async () => {
    const { email } = await createTestUser();

    await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const firstToken = extractToken(sentEmails[0]?.resetUrl);

    await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const secondToken = extractToken(sentEmails[1]?.resetUrl);

    const firstRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: firstToken, newPassword: 'newPassword123' }),
    });
    assert.equal(firstRes.status, 400);

    const secondRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: secondToken, newPassword: 'newPassword123' }),
    });
    assert.equal(secondRes.status, 200);
  });

  it('enforces password policy without consuming a valid token', async () => {
    const { email } = await createTestUser();

    await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const rawToken = extractToken(sentEmails[0]?.resetUrl);

    const shortRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: rawToken, newPassword: 'short' }),
    });
    assert.equal(shortRes.status, 400);

    const validRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: rawToken, newPassword: 'validLongPassword123' }),
    });
    assert.equal(validRes.status, 200);
  });
});
