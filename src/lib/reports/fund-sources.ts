import type { RiskReport, TransactionEvidence } from "@/lib/risk/types";
import { usdtUnits } from "@/lib/risk/usdt";
import { savedTransactions } from "./saved-risk";

export type FundSourceKind = "ofac" | "service" | "unlabelled" | "unattributed";

export type FundSource = {
  address: string | null;
  labels: string[];
  units: bigint;
  transactions: Map<string, { units: bigint; timestamp?: number }>;
};

function positiveUnits(amount: number, scale: number) {
  const units = Math.round(amount * scale);
  return Number.isSafeInteger(units) && units > 0 ? BigInt(units) : BigInt(0);
}

function savedSender(tx: TransactionEvidence, address: string, amount: bigint) {
  const sender = tx.from?.length === 1 ? tx.from[0] : undefined;
  if (!sender || sender === address || !tx.to?.includes(address)) return null;
  if (tx.asset === "USDT") return tx.attribution === "direct" ? sender : null;
  // BTC inputs alone do not attribute an output. Require a saved attribution for the full receipt.
  const attributed = tx.transfers?.filter(transfer => transfer.from === sender && transfer.to === address)
    .reduce((sum, transfer) => sum + positiveUnits(transfer.amount, 100_000_000), BigInt(0));
  return tx.attribution === "utxo" && attributed === amount ? sender : null;
}

type Allocation = { address: string | null; units: bigint };

function savedRecipients(tx: TransactionEvidence, wallet: string, units: bigint): Allocation[] {
  const unknown = { address: null, units };
  if (tx.from?.length !== 1 || tx.from[0] !== wallet) return [unknown];
  if (tx.asset === "USDT") {
    const recipient = tx.to?.length === 1 && tx.attribution === "direct" ? tx.to[0] : null;
    return [{ address: recipient && recipient !== wallet ? recipient : null, units }];
  }
  if (tx.attribution !== "utxo" || !tx.transfers?.length) return [unknown];

  const parts: Allocation[] = [];
  let remaining = units;
  for (const leg of tx.transfers) {
    if (leg.from !== wallet || !leg.to || !tx.to?.includes(leg.to)) return [unknown];
    if (leg.to === wallet) continue;
    const value = positiveUnits(leg.amount, 100_000_000);
    if (leg.amount === 0) continue;
    if (!value || value > remaining) return [unknown];
    remaining -= value;
    parts.push({ address: leg.to, units: value });
  }
  if (remaining) parts.push({ address: null, units: remaining });
  return parts;
}

export function savedFundSources(report: RiskReport, direction: "incoming" | "outgoing" = "incoming") {
  const asset: TransactionEvidence["asset"] = report.chain === "bitcoin" ? "BTC" : "USDT";
  const scale = asset === "BTC" ? 100_000_000 : 1_000_000;
  const ofac = new Set<string>();
  const labels = new Map<string, string[]>();
  for (const party of report.counterparties ?? []) {
    if (party.flags?.includes("OFAC_SDN")) ofac.add(party.address);
    if (party.serviceLabels?.length) labels.set(party.address, party.serviceLabels);
  }
  for (const flag of report.flags ?? []) {
    for (const evidence of flag.evidence ?? []) {
      if (flag.code === "OFAC_COUNTERPARTY" && evidence.kind === "ofac") ofac.add(evidence.address);
      if (flag.code === "SERVICE_COUNTERPARTY" && evidence.kind === "service") labels.set(evidence.address, evidence.labels);
    }
  }

  const sources = new Map<FundSourceKind, Map<string | null, FundSource>>();
  const seen = new Set<string>();
  let total = BigInt(0);
  for (const tx of savedTransactions(report, direction)) {
    if (tx.asset !== asset) continue;
    const units = asset === "USDT" && typeof tx.amountUnits === "string" && /^\d{1,81}$/.test(tx.amountUnits)
      ? usdtUnits(tx) : positiveUnits(tx.amount, scale);
    if (units <= BigInt(0)) continue;

    const hash = tx.txId.toLowerCase();
    // One BTC net receipt per transaction. In TRON, several transfer events may share a hash.
    const event = asset === "BTC" ? hash : Number.isSafeInteger(tx.eventIndex) ? `${hash}:${tx.eventIndex}` : null;
    if (event !== null) {
      if (seen.has(event)) continue;
      seen.add(event);
    }

    const allocations = direction === "outgoing" ? savedRecipients(tx, report.address, units)
      : [{ address: savedSender(tx, report.address, units), units }];
    for (const part of allocations) {
      const { address } = part;
      const savedLabels = address ? labels.get(address) ?? [] : [];
      const kind = address === null ? "unattributed" : ofac.has(address) ? "ofac" : savedLabels.length ? "service" : "unlabelled";
      const rows = sources.get(kind) ?? new Map<string | null, FundSource>();
      const row = rows.get(address) ?? { address, labels: savedLabels, units: BigInt(0), transactions: new Map() };
      const previous = row.transactions.get(hash);
      row.transactions.set(hash, { units: (previous?.units ?? BigInt(0)) + part.units, timestamp: previous?.timestamp ?? tx.timestamp });
      row.units += part.units;
      total += part.units;
      rows.set(address, row);
      sources.set(kind, rows);
    }
  }

  const byVolume = (a: { units: bigint }, b: { units: bigint }) => a.units === b.units ? 0 : a.units > b.units ? -1 : 1;
  const groups = [...sources].map(([kind, rows]) => ({
    kind,
    rows: [...rows.values()].sort(byVolume),
    units: [...rows.values()].reduce((sum, row) => sum + row.units, BigInt(0)),
  })).sort(byVolume);
  return { asset, scale, total, groups };
}
