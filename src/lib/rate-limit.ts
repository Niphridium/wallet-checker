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

export function rateLimit(key: string, limit: number): RateLimitResult {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (hits.length >= limit) {
    return { ok: false, retryAfter: Math.ceil((hits[0] + WINDOW_MS - now) / 1000) };
  }
  hits.push(now);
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

export const LIMITS = {
  /** проверок адресов в минуту с одного IP */
  check: 20,
  /** PDF в минуту с одного IP */
  pdf: 6,
};
