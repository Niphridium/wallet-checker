import "server-only";

/**
 * Простой лимит запросов по IP (скользящее окно, в памяти процесса).
 * Защищает блокчейн-API и генерацию PDF от массового опроса.
 * На Vercel каждый инстанс держит свой счётчик — для MVP достаточно;
 * с ростом нагрузки переедет в Upstash/Redis.
 */
const WINDOW_MS = 60_000;
const buckets = new Map<string, number[]>();

export interface RateLimitResult {
  ok: boolean;
  /** Через сколько секунд можно повторить */
  retryAfter: number;
}

/** `cost` counts one request as several, for example one per address it reads. */
export function rateLimit(key: string, limit: number, cost = 1): RateLimitResult {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (hits.length + cost > limit) {
    // The wait until enough old hits have left the window (a cost above the limit never fits).
    const freed = hits[hits.length + cost - limit - 1] ?? now;
    return { ok: false, retryAfter: Math.max(1, Math.ceil((freed + WINDOW_MS - now) / 1000)) };
  }
  for (let i = 0; i < cost; i++) hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 10_000) {
    // не даём карте расти бесконечно
    for (const [k, v] of buckets) {
      if (v.every((t) => now - t >= WINDOW_MS)) buckets.delete(k);
    }
  }
  return { ok: true, retryAfter: 0 };
}

export function clientIp(headers: Headers): string {
  return (
    headers.get("x-real-ip") ??
    headers.get("x-forwarded-for")?.split(",")[0].trim() ??
    "unknown"
  );
}

/** Requests per minute. The key is the client IP, or the owner ID where the name says so. */
export const LIMITS = {
  check: 20,
  reportView: 60,
  /** PDF and Excel files */
  file: 6,
  graphNeighbors: 12,
  /** Addresses a minute, not requests: one request reads up to 12 address histories. */
  graphPeerLinks: 120,
  transactionAnalysis: 10,
  /** Signed-in workspace requests */
  workspace: 60,
  personalLists: 15,
  personalMatches: 30,
  accountWrite: 10,
  deepCheckPerOwner: 4,
  monitorPerOwner: 6,
};
