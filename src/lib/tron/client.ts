import "server-only";
import { outboundFetch } from "@/lib/outbound";
import type { HistoryScope, TronHistoryCursor } from "../cases/deep-check-jobs";
import type { NativeTrxHistory, TronTransferConflict, TronTransferObservation } from "../risk/types";
import bs58 from "bs58";
import { TRON_ADDRESS_RE } from "@/lib/chains/tron";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { TransferObservations, USDT_CONTRACT } from "../risk/usdt";

/**
 * Минимальный клиент публичного TronGrid API (открытые on-chain данные).
 * Ключ необязателен: без него лимит ~3 запроса/сек, с ключом — выше.
 * Ключ бесплатный: https://www.trongrid.io → переменная TRONGRID_API_KEY.
 * Перед коммерческим запуском — прочитать ToS TronGrid.
 */

export { USDT_CONTRACT } from "../risk/usdt";
/** Converts a 20-byte address, optionally prefixed with TRON's network byte, to Base58Check. */
export function hexToTron(address: string): string {
  const body = Buffer.from("41" + address.slice(-40), "hex");
  const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest();
  return bs58.encode(Buffer.concat([body, sha(sha(body)).subarray(0, 4)]));
}
const USDT_DECIMALS = 1_000_000;
const API_KEY = process.env.TRONGRID_API_KEY;
const TRANSFER_PAGE_SIZE = 200;
const MAX_TRANSFER_PAGES = 5;
const MAX_EVENT_LOOKUPS = 12;

const accountResponse = z.object({
  success: z.literal(true).optional(),
  error: z.never().optional(),
  Error: z.never().optional(),
  data: z.array(z.object({
    address: z.string().min(1),
    create_time: z.number().int().nonnegative().optional(),
    latest_opration_time: z.number().int().nonnegative().optional(),
    balance: z.number().int().nonnegative().optional(),
  })).max(1),
});

const transferPage = z.object({
  success: z.literal(true).optional(),
  error: z.never().optional(),
  Error: z.never().optional(),
  data: z.array(z.object({ type: z.string() }).passthrough()).max(TRANSFER_PAGE_SIZE),
  meta: z.object({ fingerprint: z.string().min(1).optional() }).optional(),
});
const eventIndex = z.union([z.string().regex(/^\d+$/).transform(Number), z.number()])
  .pipe(z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER));
const transferEvent = z.object({
  transaction_id: z.string().regex(/^[a-f\d]{64}$/i),
  from: z.string().min(1),
  to: z.string().min(1),
  value: z.string().regex(/^\d{1,78}$/),
  block_timestamp: z.number().int().positive().max(8.64e15),
  event_index: eventIndex.optional(),
  token_info: z.object({ address: z.string() }).optional(),
});
const transactionEvents = z.object({
  success: z.literal(true),
  data: z.array(z.object({
    event_name: z.string(), transaction_id: z.string(), contract_address: z.string(), event_index: eventIndex,
    result: z.unknown(),
  })),
  meta: z.object({ fingerprint: z.string().optional() }).optional(),
});
const transferResult = z.object({ from: z.string(), to: z.string(), value: z.string().regex(/^\d{1,78}$/) });
const contractReply = z.object({
  success: z.literal(true).optional(),
  error: z.never().optional(),
  Error: z.never().optional(),
  result: z.object({ result: z.literal(true).optional() }).optional(),
  constant_result: z.tuple([z.string().regex(/^[a-f\d]{1,64}$/i)]),
});

/* --- ограничитель частоты: разносим СТАРТ запросов, сами запросы идут параллельно --- */
const MIN_GAP_MS = API_KEY ? 70 : 340;
/**
 * Without a key TronGrid allows 300 credits a second, and one TRC-20 history page costs 200
 * (https://developers.tron.network/reference/rate-limits), so such pages start at least 2/3 s apart.
 */
const HISTORY_GAP_MS = API_KEY ? MIN_GAP_MS : 667;
const gapAfter = (path: string) => path.includes("/transactions/trc20") ? HISTORY_GAP_MS : MIN_GAP_MS;
let nextSlot = 0;
/** No request starts before this time: TronGrid suspended the client (HTTP 429, or a 403 temporary block). */
let suspendedUntil = 0;
/**
 * Longest time one request waits for suspensions to end, its own and those other requests met; then it fails.
 * Ceiling: each round of TronGrid requests that run one after another can wait this long. A report has at most
 * 10 rounds (5 history pages, event lookups, 2 TRX history pages, account with balance and blacklist,
 * counterparties); monitoring skips the TRX pages (8 rounds); a deep check over a period reads up to 6 history
 * pages (11 rounds). Suspension waits per report, by route (maxDuration in brackets):
 * - report page, /api/check (300 s) and /api/graph/[id]/neighbors (platform default): up to ~100 s.
 * - monitoring reports in /api/monitoring (120 s), the /api/account monitor start (platform default) and
 *   /api/batch-checks (300 s, one report per call): up to ~80 s.
 * - cron monitor and its retry (300 s): up to ~80 s per monitor; run-schedule.ts stops starting monitors early
 *   enough for one more slow report, and a run that is stopped anyway is retried through its lease.
 * - deep-check jobs in /api/cases/[id]/deep-check/jobs, its resume route and cron /api/cron/deep-checks
 *   (300 s each): up to ~110 s per job. Jobs keep checkpoints, and their cron resumes a stopped job.
 * Revisit if a route with a shorter maxDuration builds reports or more rounds are added.
 */
const MAX_SUSPENSION_WAIT_MS = 10_000;
/** Longest time one answer can hold the shared queue, so a bad Retry-After cannot block an instance for long. */
const MAX_QUEUE_HOLD_MS = 5 * 60_000;
/** TronGrid names the suspension in a 429: "...and the query server is suspended for 4 s". */
const SUSPENSION = /suspended for (\d+(?:\.\d+)?)\s*s/i;

/**
 * Waits for the next start slot: the gap of the previous start (`gap` is this request's) and outside a suspension.
 * Returns how long suspensions held the request, or undefined when that would exceed `budget`.
 */
async function startSlot(budget: number, gap: number, signal?: AbortSignal): Promise<number | undefined> {
  let held = 0;
  for (;;) {
    const now = Date.now();
    held += Math.max(0, suspendedUntil - now);
    if (held > budget) return undefined;
    const slot = Math.max(now, nextSlot, suspendedUntil);
    nextSlot = slot + gap;
    if (slot > now) await sleep(slot - now, undefined, { signal });
    // A suspension that began while the request waited moves it behind the suspension.
    if (Date.now() >= suspendedUntil) return held;
  }
}

/**
 * Milliseconds TronGrid suspended the client, or undefined when the answer is not a suspension:
 * a 429, or a 403 that TronGrid calls a temporary block (another 403 usually means a refused key).
 */
async function suspension(res: Response, attempt: number): Promise<number | undefined> {
  if (res.status !== 429 && res.status !== 403) return undefined;
  const body = await res.text().catch(() => "");
  if (res.status === 403 && !/temporar(?:y|ily) block|suspended/i.test(body)) return undefined;
  const named = SUSPENSION.exec(body);
  const seconds = named ? Number(named[1]) : retryAfterSeconds(res.headers.get("retry-after"));
  const ms = seconds === undefined ? 1200 * (attempt + 1) : seconds * 1000;
  // Jitter keeps parallel instances from retrying at the same moment.
  return Math.min(ms, MAX_QUEUE_HOLD_MS) + Math.random() * 500;
}

/** Retry-After as delay-seconds or an HTTP date. */
function retryAfterSeconds(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = /^\d+$/.test(value.trim()) ? Number(value) : (Date.parse(value) - Date.now()) / 1000;
  return Number.isFinite(seconds) ? Math.max(0, seconds) : undefined;
}

async function tronResponse(path: string, init?: RequestInit, retries = 3): Promise<Response> {
  const signal = init?.signal ?? undefined;
  let budget = MAX_SUSPENSION_WAIT_MS;
  for (let attempt = 0; ; attempt++) {
    const held = await startSlot(budget, gapAfter(path), signal);
    if (held === undefined) throw new Error(`TronGrid 429 ${path}`);
    budget -= held;
    const res = await outboundFetch("trongrid", path, {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(API_KEY ? { "TRON-PRO-API-KEY": API_KEY } : {}),
        ...init?.headers,
      },
      cache: "no-store",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
    });
    if (res.ok) return res;
    const wait = await suspension(res, attempt);
    // Hold the shared queue, also when this request gives up: requests sent during the suspension
    // would fail and could extend it.
    if (wait !== undefined) suspendedUntil = Math.max(suspendedUntil, Date.now() + wait);
    // A 429 is retried up to `retries` times, a temporary 403 block once.
    const limit = res.status === 429 ? retries : Math.min(retries, 1);
    if (wait === undefined || attempt >= limit || wait > budget) throw new Error(`TronGrid ${res.status} ${path}`);
  }
}

export async function tronFetch<T>(path: string, init?: RequestInit): Promise<T> {
  return (await tronResponse(path, init)).json() as Promise<T>;
}

export async function fetchSolidReceipt(txId: string, batchSignal?: AbortSignal): Promise<string> {
  const res = await tronResponse("/walletsolidity/gettransactioninfobyid", {
    method: "POST", body: JSON.stringify({ value: txId }), signal: batchSignal ?? AbortSignal.timeout(20_000),
  }, batchSignal ? 0 : 3);
  const reader = res.body?.getReader();
  if (!reader) throw new Error("receipt_unavailable");
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 256 * 1024) {
      await reader.cancel();
      throw new Error("receipt_size");
    }
    chunks.push(value);
  }
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
}

/** ABI-параметр: адрес без префикса 0x41, дополненный до 32 байт. */
function abiAddress(address: string): string {
  const bytes = bs58.decode(address).slice(1, 21);
  return Buffer.from(bytes).toString("hex").padStart(64, "0");
}

async function callUsdt(fn: string, address: string): Promise<bigint> {
  const data = await tronFetch<unknown>(
    "/wallet/triggerconstantcontract",
    {
      method: "POST",
      body: JSON.stringify({
        owner_address: address,
        contract_address: USDT_CONTRACT,
        function_selector: fn,
        parameter: abiAddress(address),
        visible: true,
      }),
    },
  );
  const parsed = contractReply.safeParse(data);
  if (!parsed.success) throw new Error(`USDT ${fn}: invalid contract response`);
  return BigInt("0x" + parsed.data.constant_result[0]);
}

/** Заморожен ли адрес Tether (блэклист в контракте USDT-TRC20). */
export async function isUsdtBlacklisted(address: string): Promise<boolean> {
  const value = await callUsdt("isBlackListed(address)", address);
  if (value === BigInt(0)) return false;
  if (value === BigInt(1)) return true;
  throw new Error("Invalid USDT blacklist result");
}

export async function getUsdtBalance(address: string): Promise<number> {
  return Number(await callUsdt("balanceOf(address)", address)) / USDT_DECIMALS;
}

export interface TronAccount {
  exists: boolean;
  createTime?: number;
  latestOperationTime?: number;
  trxBalance: number;
}

export async function getAccount(address: string): Promise<TronAccount> {
  const parsed = accountResponse.safeParse(await tronFetch<unknown>(`/v1/accounts/${address}`));
  if (!parsed.success) throw new Error("Invalid TronGrid account response");
  const acc = parsed.data.data[0];
  if (!acc) return { exists: false, trxBalance: 0 };
  const accountAddress = Buffer.from(bs58.decode(address)).subarray(0, 21).toString("hex");
  if (acc.address !== address && acc.address.toLowerCase() !== accountAddress) {
    throw new Error("TronGrid returned another account");
  }
  return {
    exists: true,
    createTime: acc.create_time,
    latestOperationTime: acc.latest_opration_time,
    trxBalance: (acc.balance ?? 0) / 1_000_000,
  };
}

const nativeTransferValue = z.object({
  owner_address: z.string().regex(/^41[a-f\d]{40}$/i),
  to_address: z.string().regex(/^41[a-f\d]{40}$/i),
  amount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

export function decodeNativeTransfer(value: unknown) {
  const data = nativeTransferValue.parse(value);
  return { from: hexToTron(data.owner_address), to: hexToTron(data.to_address), units: String(data.amount) };
}

const nativePage = z.object({
  success: z.literal(true), error: z.never().optional(), Error: z.never().optional(),
  data: z.array(z.object({
    txID: z.string().regex(/^[a-f\d]{64}$/i),
    block_timestamp: z.number().int().positive().max(8.64e15),
    raw_data: z.object({ contract: z.array(z.object({ type: z.string(), parameter: z.object({ value: z.unknown() }).optional() })).min(1) }),
    ret: z.array(z.object({ contractRet: z.string() })).optional(),
  })).max(TRANSFER_PAGE_SIZE),
  meta: z.object({ fingerprint: z.string().min(1).optional() }).optional(),
});

/** The window counts account transactions, including operations other than direct TRX payments. */
export async function getNativeTrxHistory(address: string): Promise<NativeTrxHistory> {
  const transfers: NativeTrxHistory["transfers"] = [];
  const seen = new Set<string>();
  let scanned = 0;
  let fingerprint: string | undefined;
  const signal = AbortSignal.timeout(12_000);
  try {
    for (let page = 0; page < 2; page++) {
      const params = new URLSearchParams({ limit: String(TRANSFER_PAGE_SIZE), only_confirmed: "true", order_by: "block_timestamp,desc" });
      if (fingerprint) params.set("fingerprint", fingerprint);
      const response = nativePage.parse(await tronFetch<unknown>(`/v1/accounts/${address}/transactions?${params}`, { signal }));
      const next = response.meta?.fingerprint;
      if (next && (next === fingerprint || !response.data.length)) throw new Error("Invalid TRX history cursor");
      const pageRows: NativeTrxHistory["transfers"] = [];
      const pageHashes = new Set<string>();
      for (const tx of response.data) {
        const txId = tx.txID.toLowerCase();
        if (seen.has(txId) || pageHashes.has(txId)) continue;
        pageHashes.add(txId);
        for (const [contractIndex, contract] of tx.raw_data.contract.entries()) {
          if (contract.type !== "TransferContract") continue;
          const result = tx.ret?.[contractIndex]?.contractRet;
          if (!result) throw new Error("Missing TRX execution result");
          if (result !== "SUCCESS") continue;
          const row = decodeNativeTransfer(contract.parameter?.value);
          if (row.units === "0" || (row.from !== address && row.to !== address)) continue;
          const direction = row.from === row.to ? "self" : row.to === address ? "incoming" : "outgoing";
          pageRows.push({ txId, timestamp: tx.block_timestamp, contractIndex, ...row, direction });
        }
      }
      for (const hash of pageHashes) seen.add(hash);
      scanned += pageHashes.size;
      transfers.push(...pageRows);
      fingerprint = next;
      if (!fingerprint) break;
    }
    return { status: "checked", scanned, hasMore: Boolean(fingerprint), transfers };
  } catch {
    return { status: scanned ? "partial" : "error", scanned, hasMore: true, transfers };
  }
}

export interface UsdtTransfer {
  txId: string;
  from: string;
  to: string;
  amount: number;
  timestamp: number;
  amountUnits?: string;
  eventIndex?: number;
}

type AccountTransfer = UsdtTransfer & { amountUnits: string };

function addressHex(address: string) {
  if (/^(?:0x)?(?:41)?[a-f\d]{40}$/i.test(address)) return address.slice(-40).toLowerCase();
  if (!TRON_ADDRESS_RE.test(address)) return address;
  return Buffer.from(bs58.decode(address)).subarray(1, 21).toString("hex");
}

function transferKey(transfer: Pick<AccountTransfer, "from" | "to" | "amountUnits">) {
  return JSON.stringify([addressHex(transfer.from), addressHex(transfer.to), transfer.amountUnits]);
}

async function resolveTransactionEvents(txId: string, rows: AccountTransfer[], observations: TransferObservations, signal?: AbortSignal) {
  const asBase58 = (value: string) => /^(?:0x)?(?:41)?[a-f\d]{40}$/i.test(value) ? hexToTron(value) : value;
  const groups = new Map(rows.map(row => [transferKey(row), row]));
  const events = transactionEvents.parse(await tronFetch<unknown>(`/v1/transactions/${txId}/events?only_confirmed=true`, { signal }));
  if (events.meta?.fingerprint) throw new Error("Incomplete TronGrid transaction events");
  const found = new Set<string>();
  const confirmed = new Map<number, AccountTransfer & { eventIndex: number }>();
  const logs = new Map<number, TronTransferObservation[]>();
  for (const event of events.data) {
    if (event.event_name !== "Transfer" || addressHex(event.contract_address) !== addressHex(USDT_CONTRACT)) continue;
    if (event.transaction_id.toLowerCase() !== txId) throw new Error("Unexpected TronGrid transaction event");
    const result = transferResult.parse(event.result);
    const observed: TronTransferObservation = { source: "transaction_events", from: asBase58(result.from), to: asBase58(result.to), amountUnits: BigInt(result.value).toString() };
    const siblings = logs.get(event.event_index) ?? [];
    siblings.push(observed);
    logs.set(event.event_index, siblings);
    const key = transferKey(observed);
    const row = groups.get(key);
    if (!row) continue;
    found.add(key);
    confirmed.set(event.event_index, { ...row, eventIndex: event.event_index });
  }
  for (const [index, versions] of logs) {
    const indexed = rows.filter(row => row.eventIndex === index);
    if (!indexed.length && !confirmed.has(index)) continue;
    for (const observed of versions) observations.add(txId, index, observed);
    for (const row of indexed) if (!observations.accepts(row)) found.add(transferKey(row));
  }
  if (found.size !== groups.size) throw new Error("Unmatched TronGrid transfer events");
  return [...confirmed.values()].sort((a, b) => a.eventIndex - b.eventIndex);
}

/** Последние подтверждённые переводы USDT-TRC20 в пределах бюджета запросов. */
export async function getUsdtTransfers(address: string, max = 400, range?: {
  from: number; to: number; signal?: AbortSignal;
}, checkpoint?: (step: number, rows: UsdtTransfer[], cursor: TronHistoryCursor) => Promise<void>, scope?: HistoryScope): Promise<{
  transfers: UsdtTransfer[];
  conflicts?: TronTransferConflict[];
  truncated: boolean;
}> {
  const observations = new TransferObservations();
  const byTransaction = new Map<string, AccountTransfer[]>();
  const seenFingerprints = new Set<string>();
  let fingerprint: string | undefined;
  const digests: string[] = [];
  const prior = scope?.cursor?.chain === "tron" ? scope.cursor : undefined;
  const saved = prior?.pageDigests ?? [];
  let count = 0;
  let truncated = false;
  const maxPages = range ? Math.ceil(max / TRANSFER_PAGE_SIZE) + 2 : MAX_TRANSFER_PAGES;
  for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
    const qs = new URLSearchParams({
      limit: String(TRANSFER_PAGE_SIZE),
      contract_address: USDT_CONTRACT,
      only_confirmed: "true",
    });
    if (range) {
      qs.set("min_timestamp", String(range.from));
      qs.set("max_timestamp", String(range.to));
      qs.set("order_by", "block_timestamp,desc");
    }
    if (scope) {
      if (scope.from !== undefined) qs.set("min_timestamp", String(scope.from));
      qs.set("max_timestamp", String(scope.cutoff));
      qs.set("order_by", "block_timestamp,desc");
    }
    if (fingerprint) qs.set("fingerprint", fingerprint);
    const parsed = transferPage.safeParse(await tronFetch<unknown>(`/v1/accounts/${address}/transactions/trc20?${qs}`, { signal: range?.signal }));
    if (!parsed.success) throw new Error("Invalid TronGrid transfer page");
    const page = parsed.data;
    if (checkpoint) {
      // Fingerprints can expire between sessions. Verify the original prefix with fresh cursors.
      const values = page.data.map(event => [event.type, event.transaction_id, event.event_index, event.from, event.to,
        event.value, event.block_timestamp, event.token_info && typeof event.token_info === "object" && "address" in event.token_info ? event.token_info.address : null]);
      const digest = createHash("sha256").update(JSON.stringify(values)).digest("hex");
      if (pageIndex < saved.length && (saved[pageIndex] !== digest || (!page.meta?.fingerprint && pageIndex + 1 < saved.length))) {
        throw new Error("history_changed");
      }
      if (pageIndex + 1 === saved.length && Boolean(page.meta?.fingerprint) !== prior?.hasNext) throw new Error("history_changed");
      digests.push(digest);
    }
    fingerprint = page.meta?.fingerprint;
    if (fingerprint) {
      if (page.data.length === 0 || seenFingerprints.has(fingerprint)) {
        throw new Error("Invalid TronGrid transfer pagination");
      }
      seenFingerprints.add(fingerprint);
    }
    for (const event of page.data) {
      // Approval — разрешение на списание. В оборот входят только события Transfer.
      if (event.type !== "Transfer") continue;
      const transfer = transferEvent.safeParse(event);
      if (!transfer.success) throw new Error("Invalid TronGrid transfer event");
      const t = transfer.data;
      if (scope && (t.block_timestamp > scope.cutoff || (scope.from !== undefined && t.block_timestamp < scope.from))) throw new Error("history_changed");
      if (range && (t.block_timestamp < range.from || t.block_timestamp > range.to)) {
        throw new Error("TronGrid returned a transfer outside the index window");
      }
      if ((t.from !== address && t.to !== address)
        || (t.token_info && addressHex(t.token_info.address) !== addressHex(USDT_CONTRACT))) continue;
      const txId = t.transaction_id.toLowerCase();
      const amountUnits = BigInt(t.value).toString();
      const row = { txId, from: t.from, to: t.to, amount: Number(amountUnits) / USDT_DECIMALS,
        amountUnits, timestamp: t.block_timestamp, ...(t.event_index !== undefined && { eventIndex: t.event_index }) };
      const group = byTransaction.get(txId) ?? [];
      if (row.eventIndex !== undefined) {
        observations.add(txId, row.eventIndex, { source: "account_history", from: row.from, to: row.to, amountUnits, timestamp: row.timestamp });
        if (group.some(item => item.eventIndex === row.eventIndex)) continue;
      }
      group.push(row);
      byTransaction.set(txId, group);
      count++;
    }
    if (checkpoint) {
      // A repeated hash without log indexes needs receipt reconciliation before it can be used.
      const verified = [...byTransaction.values()].filter(rows => rows.length === 1 || rows.every(row => row.eventIndex !== undefined));
      await checkpoint(pageIndex + 1, verified.flat().filter(row => observations.accepts(row)).slice(0, max), { chain: "tron", pageDigests: [...digests], hasNext: Boolean(fingerprint) });
    }
    if (!fingerprint) break;
    truncated = count >= max || pageIndex === maxPages - 1;
    if (truncated) break;
  }
  const ambiguous = [...byTransaction].filter(([, rows]) => rows.length > 1 && rows.some(row => row.eventIndex === undefined));
  if (ambiguous.length > MAX_EVENT_LOOKUPS) throw new Error("TronGrid event lookup budget exceeded");
  await Promise.all(ambiguous.map(async ([txId, rows]) => {
    byTransaction.set(txId, await resolveTransactionEvents(txId, rows, observations, range?.signal));
  }));
  const out = [...byTransaction.values()].flat().filter(row => observations.accepts(row));
  const conflicts = observations.conflicts();
  if (checkpoint && ambiguous.length) await checkpoint(maxPages + 1, out.slice(0, max), { chain: "tron", pageDigests: digests, hasNext: Boolean(fingerprint) });
  return { transfers: out.slice(0, max), truncated: truncated || out.length > max, ...(conflicts.length && { conflicts }) };
}
