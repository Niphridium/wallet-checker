import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { RiskReport } from "@/lib/risk/types";
import { storageClient, storageConfigured, verifyReport } from "./server";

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

export async function storeCheckSnapshot(result: RiskReport): Promise<CheckSnapshot> {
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
  } else if (process.env.NODE_ENV !== "production") {
    await mkdir(localDirectory, { recursive: true, mode: 0o700 });
    await writeFile(join(localDirectory, `${row.id}.json`), JSON.stringify(row), { flag: "wx", mode: 0o600 });
  } else {
    throw new Error("Check snapshot storage unavailable");
  }
  return { report, digest };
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

export async function resolveSubmittedReport(input: { checkId?: unknown; report?: RiskReport; signature?: unknown }): Promise<RiskReport | null> {
  if ("checkId" in input) {
    if (typeof input.checkId !== "string") return null;
    return (await readCheckSnapshot(input.checkId))?.report ?? null;
  }
  if (input.report && typeof input.signature === "string" && verifyReport(input.report, input.signature)) return input.report;
  return null;
}
