import "server-only";
import type { CollectedTransfer, StoppedCheck } from "./deep-check-jobs";
import type { CaseView } from "./model";
import type { Chain, TransactionEvidence } from "@/lib/risk/types";
import { storageClient } from "@/lib/storage/server";
import { usdtUnits } from "@/lib/risk/usdt";

type Collection = {
  id: string;
  state: "stopped" | "continued";
  chain: Chain;
  address: string;
  at: string;
  historyCutoff: string;
  historyPeriod?: import("./deep-check-jobs").HistoryPeriod;
  parentId?: string;
  stoppedInVersion?: number;
  reportComplete?: boolean;
  score: number | null;
  rows: CollectedTransfer[];
};

type StoredStop = {
  id: string; chain: Chain; address: string; version: number; history_cutoff: string;
  resume_of: string | null; checkpoint_rows: CollectedTransfer[];
};

export function fromEvidence(tx: TransactionEvidence): CollectedTransfer {
  const tron = tx.asset === "USDT";
  return {
    txId: tx.txId, timestamp: tx.timestamp, direction: tx.direction,
    amountUnits: tron ? usdtUnits(tx).toString() : BigInt(Math.round(tx.amount * 1e8)).toString(),
    ...(tron && { from: tx.from[0], to: tx.to[0], eventIndex: tx.eventIndex }),
  };
}

function stoppedCollection(stop: StoppedCheck, stored?: StoredStop): Collection {
  if (!stored || stored.chain !== stop.chain || stored.address !== stop.address ||
      !Array.isArray(stored.checkpoint_rows) || stored.checkpoint_rows.length !== stop.count) {
    throw new Error("Stopped collection does not match the case version");
  }
  return {
    id: stop.id, state: "stopped", chain: stop.chain, address: stop.address, at: stop.stoppedAt,
    ...(stop.historyPeriod && { historyPeriod: stop.historyPeriod }), historyCutoff: stored.history_cutoff, stoppedInVersion: stored.version, parentId: stored.resume_of ?? undefined,
    score: null, rows: stored.checkpoint_rows,
  };
}

export async function readDossierCollections(owner: string, view: CaseView) {
  const stops = view.document.stoppedChecks ?? [];
  const stored = new Map<string, StoredStop>();
  for (let start = 0; start < stops.length; start += 20) {
    const { data, error } = await storageClient().from("wallet_deep_check_jobs")
      .select("id,chain,address,version,history_cutoff,resume_of,checkpoint_rows")
      .eq("owner_id", owner).eq("case_id", view.item.id).eq("state", "stopped").lte("version", view.version)
      .in("id", stops.slice(start, start + 20).map(stop => stop.id));
    if (error) throw error;
    for (const row of data ?? []) stored.set(row.id, row);
  }
  const collections = stops.map(stop => stoppedCollection(stop, stored.get(stop.id)));
  for (const report of view.document.deepChecks ?? []) {
    if (!report.continuedCollection) continue;
    if (!report.evidence) throw new Error("Continued collection is missing its evidence");
    collections.push({
      id: report.id, state: "continued", chain: report.chain, address: report.address, at: report.generatedAt,
      ...(report.historyPeriod && { historyPeriod: report.historyPeriod }), historyCutoff: report.continuedCollection.historyCutoff, parentId: report.continuedCollection.stoppedRunId,
      reportComplete: report.complete, score: report.verdict === "insufficient" ? null : report.score,
      rows: report.evidence.map(fromEvidence),
    });
  }
  return collections.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id)).map(run => ({
    ...run, recordCount: run.rows.length,
    asset: run.chain === "bitcoin" ? "BTC" as const : "USDT" as const,
    amountBasis: run.chain === "bitcoin" ? "net_address_change" as const : "token_transfer" as const,
  }));
}

export type DossierCollection = Awaited<ReturnType<typeof readDossierCollections>>[number];
