import type { PrismaClient } from '@prisma/client';
import { prisma } from './prisma.js';
import type { RateLimitHit, RateLimitStore } from '../middleware/rate-limit.js';

const POSTGRES_PRUNE_INTERVAL = 100;

/**
 * Shared PostgreSQL-backed fixed-window rate-limit store.
 * Uses a single atomic `INSERT ... ON CONFLICT DO UPDATE` statement so counters
 * remain consistent across multiple server / Cloud Run instances and survive
 * scale-to-zero container restarts.
 */
export class PostgresRateLimitStore implements RateLimitStore {
  private opsSincePrune = 0;

  constructor(private readonly db: PrismaClient = prisma) {}

  async consume(key: string, windowMs: number, nowMs: number): Promise<RateLimitHit> {
    const now = new Date(nowMs);
    const nextExpiresAt = new Date(nowMs + windowMs);

    const rows = await this.db.$queryRaw<Array<{ count: number | bigint; expiresAt: Date | string }>>`
      INSERT INTO "RateLimitBucket" ("key", "count", "expiresAt", "updatedAt")
      VALUES (${key}, 1, ${nextExpiresAt}, ${now})
      ON CONFLICT ("key") DO UPDATE
        SET "count" = CASE
              WHEN "RateLimitBucket"."expiresAt" <= ${now} THEN 1
              ELSE "RateLimitBucket"."count" + 1
            END,
            "expiresAt" = CASE
              WHEN "RateLimitBucket"."expiresAt" <= ${now} THEN ${nextExpiresAt}
              ELSE "RateLimitBucket"."expiresAt"
            END,
            "updatedAt" = ${now}
      RETURNING "count", "expiresAt"
    `;

    const row = rows[0];
    if (!row) {
      throw new Error('Failed to persist rate limit bucket.');
    }

    this.opsSincePrune += 1;
    if (this.opsSincePrune >= POSTGRES_PRUNE_INTERVAL) {
      this.opsSincePrune = 0;
      await this.pruneExpired(now);
    }

    return {
      count: Number(row.count),
      expiresAtMs: new Date(row.expiresAt).getTime(),
    };
  }

  async pruneExpired(now: Date = new Date()): Promise<void> {
    await this.db.rateLimitBucket.deleteMany({
      where: {
        expiresAt: { lte: now },
      },
    });
  }

  async reset(): Promise<void> {
    this.opsSincePrune = 0;
    await this.db.rateLimitBucket.deleteMany();
  }
}
