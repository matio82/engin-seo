import crypto from "node:crypto";
import { lte, sql, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { rateLimits } from "../db/schema.js";

/**
 * Hashes sensitive rate-limiter identifiers (e.g. raw email or IP address)
 * using HMAC-SHA256 and a server-side secret so PII is never stored in PostgreSQL.
 */
export function hashRateLimitKey(
  namespace: string,
  rawIdentifier: string,
  secret: string,
): string {
  const digest = crypto
    .createHmac("sha256", secret)
    .update(`${namespace}:${rawIdentifier}`, "utf8")
    .digest("hex");
  return `${namespace}:${digest}`;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  count?: number;
}

export interface RateLimiter {
  consume(key: string): Promise<RateLimitDecision> | RateLimitDecision;
  reset(key: string): Promise<void> | void;
}

export interface PostgresRateLimiterOptions {
  /** Periodically purge expired rows every N consume() calls (default 100; 0 disables auto-purge). */
  cleanupEveryCalls?: number;
}

/**
 * Distributed PostgreSQL-backed rate limiter using a single atomic
 * `INSERT ... ON CONFLICT DO UPDATE` statement and database `NOW()` clock.
 * Safe across horizontal workers / Vercel serverless instances without read-check-write races.
 */
export class PostgresRateLimiter implements RateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly cleanupEveryCalls: number;
  private callCount = 0;

  constructor(
    private readonly db: AppDatabase,
    maxRequests: number,
    windowMs: number,
    options: PostgresRateLimiterOptions = {},
  ) {
    this.maxRequests = Math.max(1, Math.floor(maxRequests));
    this.windowMs = Math.max(1000, Math.floor(windowMs));
    this.cleanupEveryCalls = options.cleanupEveryCalls ?? 100;
  }

  async consume(key: string): Promise<RateLimitDecision> {
    this.callCount += 1;
    if (
      this.cleanupEveryCalls > 0 &&
      this.callCount % this.cleanupEveryCalls === 0
    ) {
      await this.cleanupExpired().catch(() => 0);
    }

    const windowInterval = sql`${this.windowMs}::bigint * INTERVAL '1 millisecond'`;
    const cap = this.maxRequests + 1;

    const [row] = await this.db
      .insert(rateLimits)
      .values({
        key,
        count: 1,
        resetAt: sql`NOW() + (${windowInterval})`,
        updatedAt: sql`NOW()`,
      })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          count: sql`CASE WHEN ${rateLimits.resetAt} <= NOW() THEN 1 ELSE LEAST(${rateLimits.count} + 1, ${cap}) END`,
          resetAt: sql`CASE WHEN ${rateLimits.resetAt} <= NOW() THEN NOW() + (${windowInterval}) ELSE ${rateLimits.resetAt} END`,
          updatedAt: sql`NOW()`,
        },
      })
      .returning({
        count: rateLimits.count,
        retryAfterSeconds: sql<number>`GREATEST(1, CEIL(EXTRACT(EPOCH FROM (${rateLimits.resetAt} - NOW()))))::int`,
      });

    const count = Number(row?.count ?? 1);
    if (count > this.maxRequests) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Number(row?.retryAfterSeconds ?? 1)),
        count,
      };
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - count),
      retryAfterSeconds: 0,
      count,
    };
  }

  async reset(key: string): Promise<void> {
    await this.db.delete(rateLimits).where(eq(rateLimits.key, key));
  }

  async cleanupExpired(): Promise<number> {
    const deleted = await this.db
      .delete(rateLimits)
      .where(lte(rateLimits.resetAt, sql`NOW()`))
      .returning({ key: rateLimits.key });
    return deleted.length;
  }
}

interface BucketEntry {
  count: number;
  resetAtMs: number;
}

/**
 * In-memory rate limiter retained strictly for isolated unit testing.
 */
export class InMemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, BucketEntry>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
  ) {}

  consume(key: string, nowMs = Date.now()): RateLimitDecision {
    this.evictExpired(nowMs);

    const existing = this.buckets.get(key);
    if (!existing || existing.resetAtMs <= nowMs) {
      this.buckets.set(key, {
        count: 1,
        resetAtMs: nowMs + this.windowMs,
      });
      return {
        allowed: true,
        remaining: Math.max(0, this.maxRequests - 1),
        retryAfterSeconds: 0,
        count: 1,
      };
    }

    if (existing.count >= this.maxRequests) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((existing.resetAtMs - nowMs) / 1000),
      );
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
        count: existing.count,
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - existing.count),
      retryAfterSeconds: 0,
      count: existing.count,
    };
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  private evictExpired(nowMs: number): void {
    if (this.buckets.size < 1000) {
      return;
    }
    for (const [k, entry] of this.buckets.entries()) {
      if (entry.resetAtMs <= nowMs) {
        this.buckets.delete(k);
      }
    }
  }
}
