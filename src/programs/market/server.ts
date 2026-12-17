import "server-only";
import { randomUUID } from "node:crypto";
import { signalTasks } from "@/core/tasks/server";
import { privateJson, readBodyBytes } from "@/lib/api/owner-route";
import { storageClient } from "@/lib/storage/server";
import { z } from "@/lib/zod";
import { BUNDLE_LIMITS, bundleHeader, bundleSituation, situationParts } from "./contract";
import { readBundle } from "./import";
import { bundleSignals, situationSignal } from "./signal";
import type { BatchPage, BatchRow, BatchView, ImportAnswer, ItemView } from "./view";

/**
 * api/market (03-market.md «Маршруты»). GET, the owner level: `?batches` (with `cursor=<id>`) a page of uploads,
 * `?batch=<id>` one upload with its lines, `?batch=<id>&item=<line>` one line. POST, a fresh code: the bytes of a file
 * with the sum in `X-Bundle-Sha256`. Every query filters by the owner, because the server key skips RLS; the SQL functions
 * hold the lock, the limits, the journal row and the signals.
 */
const id = z.uuid();
const line = z.string().regex(/^(?:[2-9]|[1-3][0-9]|4[0-6])$/).transform(Number);
const COLUMNS = "id, received_at, sha256, contract, data_kind, basis, venue, observed_from, observed_until, items, counts";

type StoredBatch = {
  id: string; received_at: string; sha256: string; contract: string; data_kind: BatchRow["dataKind"]; basis: string; venue: string;
  observed_from: string; observed_until: string; items: number; counts: string;
};
const batchRow = (row: StoredBatch): BatchRow => ({
  id: row.id, receivedAt: row.received_at, sha256: row.sha256, contract: row.contract, dataKind: row.data_kind, basis: row.basis,
  venue: row.venue, observedFrom: row.observed_from, observedUntil: row.observed_until, items: row.items, counts: JSON.parse(row.counts),
});

/** The answer of read_market_item: the exact line, its sums and the sums of the whole file. */
type ReadItem = {
  batch: string; line: number; items: number; receivedAt: string; text: string; sha256: string; stored: string; header: string;
  batchSha256: string; batchStored: string; journal: string | null; matches: boolean;
};

async function readItem(owner: string, batch: string, number: number) {
  const { data, error } = await storageClient().rpc("read_market_item", { p_owner: owner, p_batch: batch, p_line: number });
  if (error) throw error;
  return (data ?? null) as ReadItem | null;
}

const parsed = <T>(schema: z.ZodType<T>, text: string) => {
  try { return schema.safeParse(JSON.parse(text)).data ?? null; } catch { return null; }
};

export async function readMarket(request: Request, owner: string): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const keys = [...query.keys()].sort().join(",");
  if ([...query.keys()].length !== new Set(query.keys()).size) return privateJson({ error: "invalid_market" }, 400);
  if (keys === "batches" || keys === "batches,cursor") {
    const cursor = query.has("cursor") ? id.safeParse(query.get("cursor")) : null;
    if (query.get("batches") !== "" || (cursor && !cursor.success)) return privateJson({ error: "invalid_market" }, 400);
    const { data, error } = await storageClient().rpc("list_market_batches", { p_owner: owner, p_cursor: cursor?.data ?? null });
    if (error) throw error;
    return privateJson(data as BatchPage);
  }
  const batch = id.safeParse(query.get("batch"));
  if (!batch.success) return privateJson({ error: "invalid_market" }, 400);
  if (keys === "batch") return batchView(owner, batch.data);
  const item = line.safeParse(query.get("item"));
  if (keys !== "batch,item" || !item.success) return privateJson({ error: "invalid_market" }, 400);
  return itemView(owner, batch.data, item.data);
}

/**
 * One upload: its header columns, the check of its sums (read_market_item of line 1 compares the whole text, the row and
 * the journal) and, when they agree, every situation line with the task that holds its signal.
 */
async function batchView(owner: string, batch: string) {
  const { data, error } = await storageClient().from("market_batches").select(`${COLUMNS}, body`)
    .eq("owner_id", owner).eq("id", batch).maybeSingle();
  if (error) throw error;
  if (!data) return privateJson({ error: "not_found" }, 404);
  const { body, ...row } = data as StoredBatch & { body: string };
  const first = await readItem(owner, batch, 1);
  if (!first) return privateJson({ error: "not_found" }, 404);
  const check = { matches: first.matches, computed: first.batchSha256, stored: first.batchStored, journal: first.journal };
  const view: BatchView = { batch: batchRow(row), check, header: null, situations: [] };
  if (!check.matches) return privateJson(view);
  const bundle = readBundle(new TextEncoder().encode(body), row.sha256);
  if (!bundle.ok) throw new Error(`stored batch ${batch} does not read: ${bundle.code}`);
  const { engine, exportedAt, rules, selection, gaps } = bundle.header;
  const tasks = await signalTasks(owner, bundle.items.map(entry => `market:${entry.situation.id}`));
  return privateJson({
    ...view,
    header: { engine, exportedAt, rules, selection, gaps },
    situations: bundle.items.map(({ line: number, situation }) => ({
      line: number, id: situation.id, symbol: situationParts(situation.id).symbol, start: situation.start, end: situation.end, minutes: situation.minutes,
      coverage: situation.coverage, promote: situation.promote, rules: situation.rules.map(rule => rule.code),
      task: tasks.get(`market:${situation.id}`) ?? null,
    })),
  } satisfies BatchView);
}

/** One line: the situation as the signal that was made of it (the same facts as in «Входящие»), its sums and its task. */
async function itemView(owner: string, batch: string, number: number) {
  const item = await readItem(owner, batch, number);
  if (!item) return privateJson({ error: "not_found" }, 404);
  const header = item.matches ? parsed(bundleHeader, item.header) : null;
  const situation = item.matches ? parsed(bundleSituation, item.text) : null;
  const signal = header && situation
    ? situationSignal({ id: item.batch, sha256: item.batchStored }, header, { line: number, text: item.text, sha256: item.sha256, situation }) : null;
  const tasks = signal ? await signalTasks(owner, [signal.dedupeKey]) : new Map<string, string>();
  return privateJson({
    batch: item.batch, line: item.line, items: item.items, receivedAt: item.receivedAt,
    check: { matches: item.matches, computed: item.batchSha256, stored: item.batchStored, journal: item.journal, line: { computed: item.sha256, stored: item.stored } },
    signal, task: signal ? tasks.get(signal.dedupeKey) ?? null : null,
  } satisfies ItemView);
}

/**
 * The import (03-market.md «Отказы и откат»). The bytes are read only after the fresh code passed and only up to 1 MiB;
 * the file is checked whole before anything is stored; the batch gets its id here, so every envelope can name it. The
 * answer of import_market_batch: 201 a new batch, 200 the same file again (nothing written), 409 a limit; a full journal
 * of the day is 429 (ownerRoute). Every refusal comes before the database writes anything.
 */
export async function importMarket(request: Request, owner: string): Promise<Response> {
  const bytes = await readBodyBytes(request, BUNDLE_LIMITS.bytes);
  if (!bytes) return privateJson({ error: "too_large" }, 413);
  const bundle = readBundle(bytes, request.headers.get("x-bundle-sha256"));
  if (!bundle.ok) {
    const { code, line: at, path } = bundle;
    return privateJson({ error: code, ...(at === undefined ? {} : { line: at }), ...(path === undefined ? {} : { path }) }, bundle.status);
  }
  const batch = randomUUID();
  const { data, error } = await storageClient().rpc("import_market_batch", {
    p_owner: owner, p_id: batch, p_body: new TextDecoder().decode(bytes), p_sha256: bundle.sha256,
    p_signals: bundleSignals({ id: batch, sha256: bundle.sha256 }, bundle),
  });
  if (error) throw error;
  const answer = data as { result: string; [key: string]: unknown };
  switch (answer.result) {
    case "imported": return privateJson(answer as ImportAnswer, 201);
    case "exists": return privateJson(answer as ImportAnswer);
    // The part «Рынок: партии» (40 MiB) or the 400 MiB mark (C-39): what is used and what the file would add.
    case "storage_limit": return privateJson({ error: "market_storage_limit", added: answer.added, parts: answer.parts }, 409);
    case "batch_limit": return privateJson({ error: "batch_limit", used: answer.used, limit: answer.limit }, 409);
    // The file does not fit the core's daily reserve of the market or the part «signals»: nothing of it was written.
    case "capped": return answer.reason === "space" ? privateJson({ error: "signals_storage_limit", line: answer.line }, 409)
      : privateJson({ error: "daily_allowance", line: answer.line, allowance: answer.allowance }, 409);
    default: return privateJson({ error: "unavailable" }, 503);
  }
}
