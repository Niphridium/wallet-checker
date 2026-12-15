import { attributedTransfers, type GraphTransaction } from "@/lib/risk/graph";
import type { CaseDocument } from "./model";
import type { Chain, RiskReport } from "@/lib/risk/types";
import { usdtFromUnits, usdtUnits } from "@/lib/risk/usdt";
import { formatGraphUnits, parseTransferFilter, transactionUnits, transferTimeMatches, type GraphAsset, type TransferFilterInput } from "@/lib/risk/graph-transfer-filter";

export type PathTransfer = GraphTransaction & {
  from: string;
  to: string;
  reportId: string;
  checkedAt: string;
};
export type CasePathInput = Omit<TransferFilterInput, "asset"> & { asset: GraphAsset };
export type CasePathCriteria = { asset: GraphAsset; from?: string; through?: string; minimumUnits?: string };
export type CasePath = { chain: Chain; hops: PathTransfer[]; criteria?: CasePathCriteria };
export type SavedCasePath = CasePath & { id: string; savedAt: string };

const PATH_RESULTS = 10;
export const pathAsset = (chain: Chain): GraphAsset => chain === "bitcoin" ? "BTC" : "USDT";

export function parseCasePathCriteria(chain: Chain, input: CasePathInput) {
  if (input.asset !== pathAsset(chain)) return { error: "asset" } as const;
  const parsed = parseTransferFilter(input);
  if ("error" in parsed) return parsed;
  const { filter } = parsed;
  const criteria: CasePathCriteria = {
    asset: input.asset, from: input.from || undefined, through: input.through || undefined, minimumUnits: filter.minimum?.toString(),
  };
  return { filter, criteria };
}

function evidenceByTransfer(report: RiskReport, from: string, to: string) {
  const asset = pathAsset(report.chain);
  const precision = asset === "BTC" ? 8 : 6;
  const transfers = new Map<string, PathTransfer>();
  const indexed = new Map<string, Set<number>>();
  for (const tx of report.evidence ?? []) {
    if (tx.asset !== asset || !tx.txId) continue;
    for (const leg of attributedTransfers(tx)) {
      if (leg.from === leg.to || !Number.isFinite(leg.amount) || leg.amount <= 0) continue;
      if (leg.from !== from && leg.to !== to) continue;
      if (leg.from !== report.address && leg.to !== report.address) continue;
      const key = JSON.stringify([leg.from, leg.to, tx.txId]);
      if (asset === "USDT" && tx.eventIndex !== undefined) {
        const events = indexed.get(key) ?? new Set<number>();
        if (events.has(tx.eventIndex)) continue;
        events.add(tx.eventIndex);
        indexed.set(key, events);
      }
      const prior = transfers.get(key);
      const units = asset === "USDT" && tx.amountUnits !== undefined
        ? (prior ? usdtUnits(prior) : BigInt(0)) + usdtUnits({ amount: leg.amount, amountUnits: tx.amountUnits })
        : undefined;
      transfers.set(key, {
        ...leg, txId: tx.txId, timestamp: tx.timestamp, reportId: report.id,
        checkedAt: report.facts.indexedHistory?.updatedAt ?? report.generatedAt,
        amount: units === undefined ? Number(((prior?.amount ?? 0) + leg.amount).toFixed(precision)) : usdtFromUnits(units),
        ...(units !== undefined && { amountUnits: units.toString() }),
      });
    }
  }
  return transfers;
}

export function casePathChain(document: CaseDocument, from: string, to: string) {
  const chain = document.addresses.find(item => item.address === from)?.chain;
  return from !== to && chain && document.addresses.some(item => item.address === to && item.chain === chain) ? chain : undefined;
}

export function findCasePaths(document: CaseDocument, from: string, to: string, input?: CasePathInput): CasePath[] {
  const chain = casePathChain(document, from, to);
  if (!chain) return [];
  const selection = input ? parseCasePathCriteria(chain, input) : undefined;
  if (selection && "error" in selection) return [];
  const asset = pathAsset(chain);

  const transfers = new Map<string, PathTransfer>();
  for (const report of document.deepChecks ?? []) {
    if (report.chain !== chain || (report.address !== from && report.address !== to) || report.facts.historyStatus === "error") continue;
    for (const [key, transfer] of evidenceByTransfer(report, from, to)) {
      const previous = transfers.get(key);
      // Group rows within one report, then keep one observation of that transaction and pair across reports.
      const units = transactionUnits(transfer, asset);
      const priorUnits = previous ? transactionUnits(previous, asset) : BigInt(0);
      const hasTime = Boolean(transfer.timestamp);
      const priorHasTime = Boolean(previous?.timestamp);
      if (!previous || units > priorUnits || (units === priorUnits
        && (hasTime === priorHasTime ? transfer.checkedAt > previous.checkedAt : hasTime))) {
        transfers.set(key, transfer);
      }
    }
  }
  const filter = selection?.filter;
  const newestFirst = [...transfers.values()].filter(transfer => !filter || (transferTimeMatches(transfer.timestamp, filter)
    && (filter.minimum === undefined || transactionUnits(transfer, asset) >= filter.minimum)))
    .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0) || a.txId.localeCompare(b.txId));
  const context = { chain, ...(selection && { criteria: selection.criteria }) };
  const direct = newestFirst.find(transfer => transfer.from === from && transfer.to === to);
  const results: CasePath[] = direct ? [{ ...context, hops: [direct] }] : [];
  const incoming = new Map<string, PathTransfer[]>();
  for (const transfer of newestFirst) {
    if (transfer.from !== from || transfer.to === to || !transfer.timestamp) continue;
    const legs = incoming.get(transfer.to);
    if (legs) legs.push(transfer);
    else incoming.set(transfer.to, [transfer]);
  }
  const used = new Set<string>();
  for (const second of newestFirst) {
    if (results.length >= PATH_RESULTS) break;
    if (second.to !== to || second.from === from || !second.timestamp || used.has(second.from)) continue;
    const time = second.timestamp;
    const first = incoming.get(second.from)?.find(transfer => (transfer.timestamp ?? Infinity) < time && transfer.txId !== second.txId);
    if (!first) continue;
    results.push({ ...context, hops: [first, second] });
    used.add(second.from);
  }
  return results;
}

export function casePathKey(path: CasePath) {
  return JSON.stringify([path.chain, path.hops.map(hop => [hop.from, hop.to, hop.txId, hop.amount, hop.timestamp]),
    ...(path.criteria ? [casePathCriteriaKey(path.criteria)] : [])]);
}

export function casePathCriteriaKey(criteria?: CasePathCriteria) {
  return criteria && [criteria.asset, criteria.from ?? "", criteria.through ?? "", criteria.minimumUnits ?? ""].join("|");
}

export function pathCriteriaText(criteria: CasePathCriteria, lang: "en" | "ru") {
  const ru = lang === "ru";
  return [criteria.asset,
    criteria.from && `${ru ? "с" : "from"} ${criteria.from} UTC`,
    criteria.through && `${ru ? "по" : "through"} ${criteria.through} UTC`,
    criteria.minimumUnits !== undefined && `${ru ? "на каждом переходе" : "per hop"} ≥ ${formatGraphUnits(criteria.minimumUnits, criteria.asset, lang)} ${criteria.asset}`,
  ].filter(Boolean).join(" · ");
}
