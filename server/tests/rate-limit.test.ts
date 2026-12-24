import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Request, Response } from 'express';
import {
  MemoryRateLimitStore,
  RATE_LIMIT_EXCEEDED_MESSAGE,
  RATE_LIMIT_UNAVAILABLE_MESSAGE,
  createRateLimiter,
  extractClientIp,
  extractHashedEmailFromBody,
  parsePositiveIntEnv,
  resolveTrustProxySetting,
  type RateLimitStore,
} from '../src/middleware/rate-limit.js';

interface MockExecutionResult {
  nextCalled: boolean;
  statusCode: number;
  headers: Record<string, string>;
  body: unknown;
}

async function runMiddleware(
  middleware: ReturnType<typeof createRateLimiter>,
  reqOverrides: { ip?: string; body?: unknown },
): Promise<MockExecutionResult> {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = undefined;
  let nextCalled = false;

  const req = {
    ip: reqOverrides.ip ?? '203.0.113.10',
    body: reqOverrides.body,
    socket: { remoteAddress: reqOverrides.ip ?? '203.0.113.10' },
  } as unknown as Request;

  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = String(value);
      return this;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    },
  } as unknown as Response;

  await middleware(req, res, () => {
    nextCalled = true;
  });

  return { nextCalled, statusCode, headers, body };
}

describe('rate-limit middleware & MemoryRateLimitStore', () => {
  it('allows requests up to the limit, blocks over-limit requests with 429, and resets via virtual clock without waiting', async () => {
    const store = new MemoryRateLimitStore();
    let currentTimeMs = 1_700_000_000_000;
    const windowMs = 15 * 60 * 1000;

    const limiter = createRateLimiter({
      getStore: () => store,
      now: () => currentTimeMs,
      rules: [
        {
          name: 'test-ip',
          windowMs: () => windowMs,
          max: () => 3,
          keyGenerator: (req) => `test:ip:${extractClientIp(req)}`,
        },
      ],
    });

    const r1 = await runMiddleware(limiter, { ip: '198.51.100.1' });
    const r2 = await runMiddleware(limiter, { ip: '198.51.100.1' });
    const r3 = await runMiddleware(limiter, { ip: '198.51.100.1' });

    assert.equal(r1.nextCalled, true);
    assert.equal(r1.headers['ratelimit-limit'], '3');
    assert.equal(r1.headers['ratelimit-remaining'], '2');

    assert.equal(r2.nextCalled, true);
    assert.equal(r2.headers['ratelimit-remaining'], '1');

    assert.equal(r3.nextCalled, true);
    assert.equal(r3.headers['ratelimit-remaining'], '0');

    // Advance virtual clock by 5 minutes (still inside 15-minute window)
    currentTimeMs += 5 * 60 * 1000;
    const blocked = await runMiddleware(limiter, { ip: '198.51.100.1' });
    assert.equal(blocked.nextCalled, false);
    assert.equal(blocked.statusCode, 429);
    assert.deepEqual(blocked.body, { message: RATE_LIMIT_EXCEEDED_MESSAGE });
    assert.equal(blocked.headers['ratelimit-remaining'], '0');
    assert.equal(blocked.headers['retry-after'], '600');

    // Different IP is unaffected
    const otherIp = await runMiddleware(limiter, { ip: '198.51.100.2' });
    assert.equal(otherIp.nextCalled, true);

    // Advance virtual clock past window expiry without real-time waiting
    currentTimeMs += 10 * 60 * 1000 + 1;
    const afterReset = await runMiddleware(limiter, { ip: '198.51.100.1' });
    assert.equal(afterReset.nextCalled, true);
    assert.equal(afterReset.headers['ratelimit-remaining'], '2');
  });

  it('enforces dual IP and IP+account limits independently to stop both targeted guessing and credential stuffing', async () => {
    const store = new MemoryRateLimitStore();
    const currentTimeMs = 1_700_000_000_000;

    const limiter = createRateLimiter({
      getStore: () => store,
      now: () => currentTimeMs,
      rules: [
        {
          name: 'login-ip',
          windowMs: () => 900_000,
          max: () => 4,
          keyGenerator: (req) => `login:ip:${extractClientIp(req)}`,
        },
        {
          name: 'login-ip-email',
          windowMs: () => 900_000,
          max: () => 2,
          keyGenerator: (req) => {
            const hash = extractHashedEmailFromBody(req);
            return hash ? `login:ip-email:${extractClientIp(req)}:${hash}` : null;
          },
        },
      ],
    });

    // 2 attempts on Alice pass; 3rd attempt on Alice is blocked by IP+account limit (max 2)
    assert.equal(
      (await runMiddleware(limiter, { ip: '203.0.113.5', body: { email: 'alice@tutorhub.dev' } }))
        .nextCalled,
      true,
    );
    assert.equal(
      (await runMiddleware(limiter, { ip: '203.0.113.5', body: { email: 'ALICE@tutorhub.dev ' } }))
        .nextCalled,
      true,
    );
    const aliceBlocked = await runMiddleware(limiter, {
      ip: '203.0.113.5',
      body: { email: 'alice@tutorhub.dev' },
    });
    assert.equal(aliceBlocked.nextCalled, false);
    assert.equal(aliceBlocked.statusCode, 429);

    // Bob on the same shared IP still gets through on the 4th total IP request, then 5th IP request hits IP limit (max 4)
    const bobAllowed = await runMiddleware(limiter, {
      ip: '203.0.113.5',
      body: { email: 'bob@tutorhub.dev' },
    });
    assert.equal(bobAllowed.nextCalled, true);

    const ipBlocked = await runMiddleware(limiter, {
      ip: '203.0.113.5',
      body: { email: 'charlie@tutorhub.dev' },
    });
    assert.equal(ipBlocked.nextCalled, false);
    assert.equal(ipBlocked.statusCode, 429);
  });

  it('hashes normalized emails with SHA-256 and rejects invalid or oversized email payloads', () => {
    const hashA = extractHashedEmailFromBody({
      body: { email: '  Student@TutorHub.DEV ' },
    } as Request);
    const hashB = extractHashedEmailFromBody({
      body: { email: 'student@tutorhub.dev' },
    } as Request);

    assert.ok(hashA);
    assert.equal(hashA, hashB);
    assert.match(hashA, /^[a-f0-9]{64}$/);
    assert.equal(hashA.includes('student'), false);

    assert.equal(extractHashedEmailFromBody({ body: {} } as Request), null);
    assert.equal(extractHashedEmailFromBody({ body: { email: '   ' } } as Request), null);
    assert.equal(extractHashedEmailFromBody({ body: { email: 123 } } as Request), null);
    assert.equal(
      extractHashedEmailFromBody({ body: { email: `${'a'.repeat(321)}@x.dev` } } as Request),
      null,
    );
  });

  it('returns safe 503 response when the backing store fails unexpectedly', async () => {
    const failingStore: RateLimitStore = {
      async consume() {
        throw new Error('sensitive db connection string leak');
      },
      async reset() {},
    };

    const limiter = createRateLimiter({
      getStore: () => failingStore,
      rules: [
        {
          name: 'test',
          windowMs: () => 60_000,
          max: () => 5,
          keyGenerator: () => 'key',
        },
      ],
    });

    const res = await runMiddleware(limiter, {});
    assert.equal(res.nextCalled, false);
    assert.equal(res.statusCode, 503);
    assert.deepEqual(res.body, { message: RATE_LIMIT_UNAVAILABLE_MESSAGE });
  });

  it('resolves trust proxy and numeric env settings safely', () => {
    assert.equal(resolveTrustProxySetting(undefined, 'production'), 1);
    assert.equal(resolveTrustProxySetting(undefined, 'development'), false);
    assert.equal(resolveTrustProxySetting(undefined, 'test'), false);
    assert.equal(resolveTrustProxySetting('0', 'production'), false);
    assert.equal(resolveTrustProxySetting('2', 'development'), 2);
    assert.equal(resolveTrustProxySetting('99', 'production'), 10);

    assert.equal(parsePositiveIntEnv(undefined, 10), 10);
    assert.equal(parsePositiveIntEnv('invalid', 10), 10);
    assert.equal(parsePositiveIntEnv('-5', 10, 1, 100), 1);
    assert.equal(parsePositiveIntEnv('500', 10, 1, 100), 100);
    assert.equal(parsePositiveIntEnv('25', 10, 1, 100), 25);
  });
});
