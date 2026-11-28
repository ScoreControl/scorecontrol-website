import "server-only";
import { Redis } from "@upstash/redis";

/**
 * Daily spend caps for LLM calls, per user and for the whole deployment, plus a pause switch that
 * stops all calls for an hour when the API key itself is failing (revoked, or out of credit).
 *
 * Spend is counted in nano-dollars (1e-9 USD) so per-token prices stay integers. A call reserves its
 * worst-case cost first and settles to the real cost afterwards, so concurrent calls can't overshoot.
 * Counters live in Upstash Redis when configured, in memory locally, and nowhere in production without
 * Redis: there every reservation is refused and the app falls back to its free rule-based text.
 */

export const NANO_PER_USD = 1_000_000_000;
const DEFAULT_USER_CAP_USD = 0.05;
const DEFAULT_GLOBAL_CAP_USD = 0.5;
const COUNTER_TTL_S = 48 * 60 * 60;
const PAUSE_S = 60 * 60;
const PREFIX = "scorecontrol:llm";

export type Reservation = { settle(actualNano: number): Promise<void> };
export type Budget = {
  /** Holds `estimateNano` against today's caps (UTC days), or returns null if either cap would be exceeded. */
  reserve(userId: string, estimateNano: number): Promise<Reservation | null>;
  paused(): Promise<boolean>;
  pause(): Promise<void>;
};

type Store = {
  incrBy(key: string, amount: number, ttlSeconds: number): Promise<number>;
  exists(key: string): Promise<boolean>;
  setFlag(key: string, ttlSeconds: number): Promise<void>;
};

/** A cap from the environment in nano-dollars. A malformed value means 0, which disables calls. */
function cap(name: string, fallbackUsd: number) {
  const raw = process.env[name]?.trim();
  const usd = raw ? Number(raw) : fallbackUsd;
  return Number.isFinite(usd) && usd >= 0 ? Math.round(usd * NANO_PER_USD) : 0;
}

export function createBudget(store: Store, now: () => Date = () => new Date()): Budget {
  return {
    async reserve(userId, estimateNano) {
      const day = now().toISOString().slice(0, 10);
      const keys = [`${PREFIX}:spend:user:${userId}:${day}`, `${PREFIX}:spend:global:${day}`];
      const caps = [cap("LLM_DAILY_USER_CAP_USD", DEFAULT_USER_CAP_USD), cap("LLM_DAILY_GLOBAL_CAP_USD", DEFAULT_GLOBAL_CAP_USD)];
      try {
        const totals = [];
        for (const key of keys) totals.push(await store.incrBy(key, estimateNano, COUNTER_TTL_S));
        if (totals.some((total, i) => total > caps[i])) {
          for (const key of keys) await store.incrBy(key, -estimateNano, COUNTER_TTL_S);
          return null;
        }
      } catch {
        return null;
      }
      return {
        async settle(actualNano) {
          const delta = Math.round(actualNano) - estimateNano;
          if (delta === 0) return;
          // On a store error the estimate stays counted, which errs toward spending less.
          for (const key of keys) await store.incrBy(key, delta, COUNTER_TTL_S).catch(() => undefined);
        },
      };
    },
    async paused() {
      // Unknown state counts as paused: a Redis outage must not turn into unlimited calls.
      return store.exists(`${PREFIX}:paused`).catch(() => true);
    },
    async pause() {
      await store.setFlag(`${PREFIX}:paused`, PAUSE_S).catch(() => undefined);
    },
  };
}

export function memoryStore(clock: () => number = Date.now): Store {
  const entries = new Map<string, { value: number; expires: number }>();
  const live = (key: string) => {
    const entry = entries.get(key);
    if (entry && entry.expires <= clock()) entries.delete(key);
    return entries.get(key);
  };
  return {
    async incrBy(key, amount, ttlSeconds) {
      const value = (live(key)?.value ?? 0) + amount;
      entries.set(key, { value, expires: clock() + ttlSeconds * 1000 });
      return value;
    },
    async exists(key) { return live(key) !== undefined; },
    async setFlag(key, ttlSeconds) { entries.set(key, { value: 1, expires: clock() + ttlSeconds * 1000 }); },
  };
}

function redisStore(redis: Redis): Store {
  return {
    async incrBy(key, amount, ttlSeconds) {
      const [value] = await redis.pipeline().incrby(key, amount).expire(key, ttlSeconds).exec<[number, number]>();
      return value;
    },
    async exists(key) { return (await redis.exists(key)) === 1; },
    async setFlag(key, ttlSeconds) { await redis.set(key, "1", { ex: ttlSeconds }); },
  };
}

let shared: { signature: string; budget: Budget | null } | undefined;

/** The app's budget for the current environment, or null when LLM spend can't be tracked safely. */
export function getBudget(): Budget | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  const signature = `${url ?? ""}|${token ?? ""}|${process.env.NODE_ENV}`;
  if (shared?.signature === signature) return shared.budget;
  let budget: Budget | null = null;
  if (url && token) {
    budget = createBudget(redisStore(new Redis({ url, token, retry: { retries: 0 }, signal: () => AbortSignal.timeout(2500) })));
  } else if (process.env.NODE_ENV !== "production") {
    budget = createBudget(memoryStore());
  }
  shared = { signature, budget };
  return budget;
}
