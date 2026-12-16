type OwnerRequest = Omit<RequestInit, "cache"> & { json?: unknown };

/**
 * Request from the browser to our own API with the session of the signed-in user.
 * `json` becomes the body. The token never leaves the site: any path outside /api/ is refused.
 */
export function ownerFetch(path: string, token: string, { json, ...options }: OwnerRequest = {}): Promise<Response> {
  if (!path.startsWith("/api/")) throw new Error("ownerFetch is for our own API only");
  const body = json === undefined ? options.body : JSON.stringify(json);
  return fetch(path, {
    ...options, body, cache: "no-store",
    headers: { ...options.headers, Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
  });
}

/** The same request when the caller needs only the JSON answer; a refusal becomes an Error with the server's code. */
export async function ownerJson<T>(path: string, token: string, options?: OwnerRequest): Promise<T> {
  const response = await ownerFetch(path, token, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "unavailable");
  return body;
}

/** Our check endpoint sends delta-seconds; intermediaries may send an HTTP date. */
export function retryAfterDelay(header: string | null, now: number): number | undefined {
  const value = header?.trim();
  if (!value) return;
  const delay = /^\d+$/.test(value) ? Number(value) * 1000
    : value.endsWith(" GMT") ? Date.parse(value) - now : NaN;
  // Never shorten a server cooldown to fit the browser's signed 32-bit timer.
  if (Number.isFinite(delay) && delay <= 2147483647) return Math.max(1000, delay);
}
