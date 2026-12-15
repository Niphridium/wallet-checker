/** Our check endpoint sends delta-seconds; intermediaries may send an HTTP date. */
export function retryAfterDelay(header: string | null, now: number): number | undefined {
  const value = header?.trim();
  if (!value) return;
  const delay = /^\d+$/.test(value) ? Number(value) * 1000
    : value.endsWith(" GMT") ? Date.parse(value) - now : NaN;
  // Never shorten a server cooldown to fit the browser's signed 32-bit timer.
  if (Number.isFinite(delay) && delay <= 2147483647) return Math.max(1000, delay);
}

export async function requestCases<T>(path: string, token: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...options,
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, ...(options?.body ? { "Content-Type": "application/json" } : {}) },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "unavailable");
  return body;
}
