import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

export const RATE_LIMIT_EXCEEDED_MESSAGE = 'Too many requests. Please try again later.';
export const RATE_LIMIT_UNAVAILABLE_MESSAGE = 'Service temporarily unavailable.';
const MAX_EMAIL_KEY_LENGTH = 320;
const MEMORY_PRUNE_INTERVAL = 200;

export interface RateLimitHit {
  count: number;
  expiresAtMs: number;
}

export interface RateLimitStore {
  consume(key: string, windowMs: number, nowMs: number): Promise<RateLimitHit>;
  reset(): Promise<void>;
}

/**
 * Process-local fixed-window rate-limit store.
 * Suitable for isolated unit tests or single-process local development only.
 * Not shared across multiple server instances or preserved across container restarts.
 */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, RateLimitHit>();
  private opsSincePrune = 0;

  async consume(key: string, windowMs: number, nowMs: number): Promise<RateLimitHit> {
    this.opsSincePrune += 1;
    if (this.opsSincePrune >= MEMORY_PRUNE_INTERVAL) {
      this.opsSincePrune = 0;
      this.pruneExpired(nowMs);
    }

    const existing = this.buckets.get(key);
    if (!existing || existing.expiresAtMs <= nowMs) {
      const fresh: RateLimitHit = {
        count: 1,
        expiresAtMs: nowMs + windowMs,
      };
      this.buckets.set(key, fresh);
      return { ...fresh };
    }

    existing.count += 1;
    return { ...existing };
  }

  async reset(): Promise<void> {
    this.buckets.clear();
    this.opsSincePrune = 0;
  }

  private pruneExpired(nowMs: number): void {
    for (const [key, bucket] of this.buckets.entries()) {
      if (bucket.expiresAtMs <= nowMs) {
        this.buckets.delete(key);
      }
    }
  }
}

export interface RateLimitRule {
  name: string;
  windowMs: () => number;
  max: () => number;
  keyGenerator: (req: Request) => string | null;
}

export interface CreateRateLimiterOptions {
  rules: RateLimitRule[];
  getStore: () => RateLimitStore;
  now?: () => number;
}

interface EvaluatedRule {
  max: number;
  remaining: number;
  resetSeconds: number;
  exceeded: boolean;
}

export function parsePositiveIntEnv(
  rawValue: string | undefined,
  fallback: number,
  min = 1,
  max = 86_400_000,
): number {
  if (!rawValue) {
    return fallback;
  }
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  const floored = Math.floor(parsed);
  if (floored < min) {
    return min;
  }
  if (floored > max) {
    return max;
  }
  return floored;
}

/**
 * Resolves Express `trust proxy` hop count.
 * Defaults to 1 hop in production (Cloud Run Google Frontend / single reverse proxy)
 * and 0 hops (false) otherwise unless TRUST_PROXY_HOPS is explicitly configured.
 */
export function resolveTrustProxySetting(
  rawHops = process.env.TRUST_PROXY_HOPS,
  nodeEnv = process.env.NODE_ENV,
): number | boolean {
  if (rawHops !== undefined && rawHops.trim() !== '') {
    const parsed = Number(rawHops);
    if (Number.isFinite(parsed)) {
      const hops = Math.max(0, Math.min(10, Math.floor(parsed)));
      return hops === 0 ? false : hops;
    }
  }
  return nodeEnv === 'production' ? 1 : false;
}

export function extractClientIp(req: Request): string {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  return ip.trim() || 'unknown';
}

/**
 * Extracts and SHA-256 hashes a normalized email from `req.body.email` so
 * rate-limit keys never store plaintext user email addresses.
 */
export function extractHashedEmailFromBody(req: Request): string | null {
  if (typeof req.body !== 'object' || req.body === null || !('email' in req.body)) {
    return null;
  }
  const rawEmail = (req.body as { email?: unknown }).email;
  if (typeof rawEmail !== 'string') {
    return null;
  }
  const normalized = rawEmail.trim().toLowerCase();
  if (!normalized || normalized.length > MAX_EMAIL_KEY_LENGTH) {
    return null;
  }
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

export function createRateLimiter(options: CreateRateLimiterOptions): RequestHandler {
  const getNow = options.now ?? (() => Date.now());

  return async (req: Request, res: Response, next: NextFunction) => {
    const nowMs = getNow();
    const store = options.getStore();
    const evaluations: EvaluatedRule[] = [];

    try {
      for (const rule of options.rules) {
        const key = rule.keyGenerator(req);
        if (!key) {
          continue;
        }
        const windowMs = rule.windowMs();
        const max = rule.max();
        const hit = await store.consume(key, windowMs, nowMs);
        const remaining = Math.max(0, max - hit.count);
        const resetSeconds = Math.max(1, Math.ceil((hit.expiresAtMs - nowMs) / 1000));
        evaluations.push({
          max,
          remaining,
          resetSeconds,
          exceeded: hit.count > max,
        });
      }
    } catch {
      if (process.env.NODE_ENV !== 'test') {
        console.error('Rate limit check failed.');
      }
      res.status(503).json({ message: RATE_LIMIT_UNAVAILABLE_MESSAGE });
      return;
    }

    const violated = evaluations.filter((item) => item.exceeded);
    if (violated.length > 0) {
      const primary = violated.reduce((prev, curr) =>
        curr.resetSeconds > prev.resetSeconds ? curr : prev,
      );
      res.setHeader('Retry-After', String(primary.resetSeconds));
      res.setHeader('RateLimit-Limit', String(primary.max));
      res.setHeader('RateLimit-Remaining', '0');
      res.setHeader('RateLimit-Reset', String(primary.resetSeconds));
      res.status(429).json({ message: RATE_LIMIT_EXCEEDED_MESSAGE });
      return;
    }

    if (evaluations.length > 0) {
      const mostRestrictive = evaluations.reduce((prev, curr) =>
        curr.remaining < prev.remaining ? curr : prev,
      );
      res.setHeader('RateLimit-Limit', String(mostRestrictive.max));
      res.setHeader('RateLimit-Remaining', String(mostRestrictive.remaining));
      res.setHeader('RateLimit-Reset', String(mostRestrictive.resetSeconds));
    }

    next();
  };
}
