import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { RiskReport } from "@/lib/risk/types";
import { storageClient, storageConfigured } from "./server";

const CHECK_ID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const table = "wallet_check_snapshots";
const localDirectory = join(process.cwd(), ".next", "cache", "wallet-check-snapshots");

type SnapshotRow = { id: string; payload: string; digest: string; expires_at: string };
type CheckSnapshot = { report: RiskReport; digest: string };

export function isCheckId(value: string): boolean {
  return CHECK_ID.test(value);
}

function digestPayload(payload: string): string {
  return createHash("sha256").update(payload).digest("hex");
}

/**
 * Newest public snapshots kept. Without a cap anonymous checks could fill the database; under normal use
 * (fewer than ~285 checks a day) every link still lives the full seven days.
 */
export const MAX_SNAPSHOT_ROWS = 2000;

/** The snapshot stored for a report object of the engine's short cache: a repeated check of it adds no row. */
const stored = new WeakMap<RiskReport, CheckSnapshot>();

/** Best effort: drops rows beyond the newest MAX_SNAPSHOT_ROWS; a failed cleanup never fails the check. */
async function dropOldRows(): Promise<void> {
  try {
    const db = storageClient();
    const { data } = await db.from(table).select("expires_at").order("expires_at", { ascending: false }).range(MAX_SNAPSHOT_ROWS, MAX_SNAPSHOT_ROWS);
    if (data?.[0]) await db.from(table).delete().lte("expires_at", data[0].expires_at);
  } catch {
    // The daily job still removes expired rows.
  }
}

export async function storeCheckSnapshot(result: RiskReport): Promise<CheckSnapshot> {
  const reused = stored.get(result);
  if (reused) return reused;
  const report = { ...result, id: randomUUID() };
  delete report.personalMatches;
  const payload = JSON.stringify(report);
  const digest = digestPayload(payload);
  const row: SnapshotRow = {
    id: report.id,
    payload,
    digest,
    expires_at: new Date(Date.now() + RETENTION_MS).toISOString(),
  };

  if (storageConfigured()) {
    const { error } = await storageClient().from(table).insert(row);
    if (error) throw new Error("Check snapshot save failed");
    await dropOldRows();
  } else if (process.env.NODE_ENV !== "production") {
    await mkdir(localDirectory, { recursive: true, mode: 0o700 });
    await writeFile(join(localDirectory, `${row.id}.json`), JSON.stringify(row), { flag: "wx", mode: 0o600 });
  } else {
    throw new Error("Check snapshot storage unavailable");
  }
  const snapshot = { report, digest };
  stored.set(result, snapshot);
  return snapshot;
}

export async function readCheckSnapshot(id: string): Promise<CheckSnapshot | null> {
  if (!isCheckId(id)) return null;
  let row: SnapshotRow | null;
  if (storageConfigured()) {
    const { data, error } = await storageClient().from(table)
      .select("id,payload,digest,expires_at").eq("id", id).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error) throw new Error("Check snapshot read failed");
    row = data;
  } else if (process.env.NODE_ENV !== "production") {
    try {
      row = JSON.parse(await readFile(join(localDirectory, `${id}.json`), "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  } else {
    throw new Error("Check snapshot storage unavailable");
  }
  if (!row || !(Date.parse(row.expires_at) > Date.now())) return null;
  if (row.id !== id || digestPayload(row.payload) !== row.digest) throw new Error("Check snapshot integrity check failed");
  const report: RiskReport = JSON.parse(row.payload);
  if (report.id !== id) throw new Error("Check snapshot ID mismatch");
  return { report, digest: row.digest };
}

/** The stored public snapshot behind a check ID that a signed-in person submits; null when it is unknown or expired. */
export async function resolveSubmittedReport(checkId: unknown): Promise<RiskReport | null> {
  return typeof checkId === "string" ? (await readCheckSnapshot(checkId))?.report ?? null : null;
}
