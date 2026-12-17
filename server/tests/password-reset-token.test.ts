import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  DEFAULT_RESET_TOKEN_TTL_MINUTES,
  MAX_RESET_TOKEN_TTL_MINUTES,
  MIN_RESET_TOKEN_TTL_MINUTES,
  generatePasswordResetToken,
  getResetTokenTtlMinutes,
  hashPasswordResetToken,
} from '../src/utils/password-reset-token.js';
import { getMailer, resetMailer } from '../src/lib/mailer.js';

const originalEnv = { ...process.env };

afterEach(() => {
  resetMailer();
  process.env = { ...originalEnv };
});

describe('password-reset-token utilities', () => {
  it('generates unique URL-safe tokens with at least 256 bits of entropy', () => {
    const tokenA = generatePasswordResetToken();
    const tokenB = generatePasswordResetToken();

    assert.notEqual(tokenA, tokenB);
    // 32 random bytes base64url-encoded without padding is 43 characters
    assert.equal(tokenA.length, 43);
    assert.match(tokenA, /^[A-Za-z0-9_-]+$/);
  });

  it('hashes tokens deterministically with SHA-256 and never returns the raw token', () => {
    const raw = generatePasswordResetToken();
    const hash1 = hashPasswordResetToken(raw);
    const hash2 = hashPasswordResetToken(raw);

    assert.equal(hash1, hash2);
    assert.equal(hash1.length, 64);
    assert.match(hash1, /^[a-f0-9]{64}$/);
    assert.notEqual(hash1, raw);
    assert.equal(hash1.includes(raw), false);
  });

  it('clamps configured TTL minutes safely', () => {
    assert.equal(getResetTokenTtlMinutes(undefined), DEFAULT_RESET_TOKEN_TTL_MINUTES);
    assert.equal(getResetTokenTtlMinutes('invalid'), DEFAULT_RESET_TOKEN_TTL_MINUTES);
    assert.equal(getResetTokenTtlMinutes('0'), MIN_RESET_TOKEN_TTL_MINUTES);
    assert.equal(getResetTokenTtlMinutes('-5'), MIN_RESET_TOKEN_TTL_MINUTES);
    assert.equal(getResetTokenTtlMinutes('999'), MAX_RESET_TOKEN_TTL_MINUTES);
    assert.equal(getResetTokenTtlMinutes('20'), 20);
  });
});

describe('mailer local dev and production safety', () => {
  it('writes reset links to MAIL_DEV_OUTBOX_DIR in non-production without logging the token', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tutorhub-dev-mail-'));
    const logged: string[] = [];
    const origLog = console.log;
    const origWarn = console.warn;
    const origError = console.error;
    console.log = (...args: unknown[]) => logged.push(args.map(String).join(' '));
    console.warn = (...args: unknown[]) => logged.push(args.map(String).join(' '));
    console.error = (...args: unknown[]) => logged.push(args.map(String).join(' '));

    try {
      process.env.NODE_ENV = 'development';
      delete process.env.MAIL_WEBHOOK_URL;
      process.env.MAIL_DEV_OUTBOX_DIR = tmpDir;

      const secretToken = 'super-secret-reset-token-123';
      await getMailer().sendPasswordResetEmail({
        to: 'student@tutorhub.dev',
        resetUrl: `http://localhost:5173/login?resetToken=${secretToken}`,
        expiresInMinutes: 15,
      });

      const files = await fs.readdir(tmpDir);
      assert.equal(files.length, 1);
      const firstFile = files[0];
      assert.ok(firstFile);
      const contents = await fs.readFile(path.join(tmpDir, firstFile), 'utf8');
      assert.equal(contents.includes(secretToken), true);
      assert.equal(logged.join('\n').includes(secretToken), false);
    } finally {
      console.log = origLog;
      console.warn = origWarn;
      console.error = origError;
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('ignores MAIL_DEV_OUTBOX_DIR and does not log tokens in production', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tutorhub-prod-mail-'));
    const logged: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => logged.push(args.map(String).join(' '));

    try {
      process.env.NODE_ENV = 'production';
      delete process.env.MAIL_WEBHOOK_URL;
      process.env.MAIL_DEV_OUTBOX_DIR = tmpDir;

      const secretToken = 'prod-secret-token-456';
      await getMailer().sendPasswordResetEmail({
        to: 'student@tutorhub.dev',
        resetUrl: `https://tutorhub.example/login?resetToken=${secretToken}`,
        expiresInMinutes: 15,
      });

      const files = await fs.readdir(tmpDir);
      assert.equal(files.length, 0);
      assert.equal(logged.join('\n').includes(secretToken), false);
    } finally {
      console.warn = origWarn;
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
