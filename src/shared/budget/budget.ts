import "server-only";
import { createHmac, hkdfSync } from "node:crypto";
import { isIP } from "node:net";
import { storageClient, storageConfigured } from "@/lib/storage/server";

/**
 * Daily limits in the database (00-security.md C-11, C-35; table core_budget, migration 20261217010000). Every call
 * that spends a source credit or stores a row takes units first: visitors from the `guest` pool, the signed-in
 * workspace from the `owner` pool. One unit is one such request. A refusal writes nothing and the call does not run.
 *
 * - `pool`: the shared pool of the day is used up, or its cap is 0 (the emergency stop).
 * - `subject`: this visitor's network used its own 200 units of the day.
 * - `unavailable`: the limit could not be read; the call does not run either.
 */
export type BudgetRefusal = "pool" | "subject" | "unavailable";

async function reserve(pool: "guest" | "owner" | "flows", cost: number, subject: () => string): Promise<BudgetRefusal | null> {
  if (!storageConfigured()) {
    // Local development without a database has no shared limit; the site itself never runs without one.
    return process.env.NODE_ENV === "production" ? "unavailable" : null;
  }
  const { data, error } = await storageClient().rpc("reserve_budget", { p_pool: pool, p_cost: cost, p_subject: subject() });
  if (error || (data !== "ok" && data !== "pool" && data !== "subject")) return "unavailable";
  return data === "ok" ? null : data;
}

/** Takes `cost` units of the guest pool and of the visitor's own network count; null when granted. */
export function reserveGuest(headers: Headers, cost = 1) {
  return reserve("guest", cost, () => guestSubject(headers));
}

/** Takes `cost` units of the owner pool, shared by the signed-in workspace; null when granted. */
export function reserveOwner(cost = 1) {
  return reserve("owner", cost, () => "");
}

/** Takes one unit of the pool of runs: 300 a day, 0 stops every new run (02-decisions.md, «Пределы»); null when granted. */
export function reserveRun() {
  return reserve("flows", 1, () => "");
}

/**
 * The visitor's network as the limit counts it (C-11 step 3): an IPv4 address whole, an IPv6 address cut to its /64
 * network, because one home or phone gets a whole /64. The platform sets x-real-ip; "unknown" when there is none.
 */
export function guestNetwork(headers: Headers): string {
  const raw = (headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0] ?? "").trim();
  const address = raw.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const kind = isIP(address);
  if (kind === 4) return address;
  if (kind !== 6) return "unknown";
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  if (mapped && isIP(mapped[1]) === 4) return mapped[1];
  // Expand "::" (an IPv4 tail counts as two groups) and keep the first four groups.
  const [head, tail] = address.toLowerCase().split("::");
  const groups = (text: string | undefined) => text ? text.split(":").flatMap(group => group.includes(".") ? ["0", "0"] : [group]) : [];
  const left = groups(head), right = groups(tail);
  const all = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  return all.slice(0, 4).map(group => parseInt(group, 16).toString(16)).join(":") + "::/64";
}

/**
 * What the table stores for a network (C-11 step 4): a keyed hash, never the address. The key comes from the database
 * key through HKDF with a constant label and the UTC day, so no new secret is needed and yesterday's hashes cannot be
 * matched with today's.
 */
export function guestSubject(headers: Headers, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  const key = Buffer.from(hkdfSync("sha256", process.env.SUPABASE_SECRET_KEY ?? "", "", `core-budget/guest-network/v1/${day}`, 32));
  return createHmac("sha256", key).update(guestNetwork(headers)).digest("hex");
}

/** Seconds until the next UTC day, when every daily pool starts again: the Retry-After of a refusal. */
export function secondsUntilNextDay(now = Date.now()) {
  const date = new Date(now);
  return Math.max(1, Math.ceil((Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1) - now) / 1000));
}

/**
 * The reply to a refused reservation: 429 until the next UTC day for a used-up limit, 503 when the limit could not be
 * read. `text` gives the error field; by default the code "rate_limit" (or "unavailable").
 */
export function limitReply(refusal: BudgetRefusal, text?: (refusal: BudgetRefusal) => string) {
  const unavailable = refusal === "unavailable";
  return Response.json({ error: text ? text(refusal) : unavailable ? "unavailable" : "rate_limit" }, {
    status: unavailable ? 503 : 429,
    headers: { "Cache-Control": "private, no-store", ...(unavailable ? {} : { "Retry-After": String(secondsUntilNextDay()) }) },
  });
}
