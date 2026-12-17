import { buildGraph, graphTransferWindows, graphAssessments, graphCategoryObservations, mergeGraphTransaction, reconcileGraphTransfers, placeBitcoinTransfers, type GraphAssessment, type GraphEdge, type GraphNode, type GraphTransaction, type ReportGraph } from "@/lib/risk/graph";
import { graphTransactionsUnits, graphVolumeUnits } from "@/lib/risk/graph-transfer-filter";
import type { Chain, RiskReport } from "@/lib/risk/types";
import type { CaseHeader } from "@/core/cases/decision";

import type { SavedCasePath } from "./paths";
import type { CaseEvidenceItem } from "./evidence";
import type { CaseAnnotation } from "./annotations";
import type { CaseGraphView } from "./graph-view";
import type { NodeMark } from "@/lib/ui/palette";
import { shortAddr } from "@/shared/short-addr";

export const CASE_LIMITS = { addresses: 40, snapshots: 12, deepChecks: 20, paths: 40, positions: 300, nodeViews: 100, nodeLabel: 60, nodeNote: 300, notes: 12_000, title: 100,
  groups: 12, groupName: 60, groupMembers: 300, nodeColors: 300 };

export const CASE_COORDINATE_LIMIT = 20_000;

export type CaseAddress = { address: string; chain: Chain };
export type CasePosition = { x: number; y: number };
export type CaseNodeView = { label?: string; note?: string; pinned?: boolean; hidden?: boolean };
export type CaseNodeViews = Record<string, CaseNodeView>;
/** A group of nodes on the investigation desk (G1): a name, one of six colours, its nodes, and whether it is closed into one node. */
export type CaseNodeGroup = { id: string; name: string; color: NodeMark; members: string[]; collapsed?: true };
export type CaseNodeColors = Record<string, NodeMark>;
export type CaseSnapshot = CaseAddress & { id: string; checkedAt: string; graph: ReportGraph };
/** A signal kept in a case: its id, when it arrived, and the exact text with its SHA-256 (ADR-005). */
export type CaseSignal = { id: string; receivedAt: string; sha256: string; body: string };
export type SnapshotBalanceSource = { snapshotId: string; assessment: GraphAssessment };

export function needsSnapshotBalances(snapshot: CaseSnapshot) {
  return !snapshot.graph.assessments?.some(a => a.chain === snapshot.chain && a.address === snapshot.address && a.balances !== undefined);
}

export function withSavedBalances(snapshot: CaseSnapshot, sources: readonly SnapshotBalanceSource[]): CaseSnapshot {
  if (!needsSnapshotBalances(snapshot)) return snapshot;
  const source = sources.find(({ snapshotId, assessment }) => snapshotId === snapshot.id &&
    assessment.chain === snapshot.chain && assessment.address === snapshot.address &&
    Date.parse(assessment.generatedAt) === Date.parse(snapshot.checkedAt))?.assessment;
  if (!source?.balances?.length) return snapshot;
  const assessments = snapshot.graph.assessments ?? [];
  const existing = assessments.find(a => a.address === source.address && a.chain === source.chain);
  if (existing && Date.parse(existing.generatedAt) !== Date.parse(source.generatedAt)) return snapshot;
  return { ...snapshot, graph: { ...snapshot.graph, assessments: existing
    ? assessments.map(a => a === existing ? { ...a, balances: source.balances } : a) : [...assessments, source] } };
}

export type CaseConclusion = {
  id: string;
  text: string;
  savedAt: string;
  savedInVersion: number;
  evidenceVersion: number;
  citations: CaseEvidenceItem[];
};
/**
 * A row taken from another case is marked `copied`. Copies saved before 2026-12-17 also name that case (`sourceCaseId`);
 * nothing writes it now, so no saved version and no file of a copy carries the number of another case (owner, 2026-12-17).
 */
export type CopiedRow = { copied?: true; sourceCaseId?: string };
export const isCopied = (row: CopiedRow) => row.copied === true || row.sourceCaseId !== undefined;
/** The row as a copy keeps it: marked, without the number of the case it came from. */
export function copiedRow<T extends CopiedRow>(row: T): T {
  const copy: T = { ...row, copied: true };
  delete copy.sourceCaseId;
  return copy;
}
/**
 * What a version stores and a file shows of a copy: its rows marked, no `importedFrom`. Only a browser draft keeps
 * `importedFrom`, to say which version the site copies when the copy is saved.
 */
export function withoutCopySource(document: CaseDocument): CaseDocument {
  const stored = { ...document };
  delete stored.importedFrom;
  if (stored.transferDecisions) stored.transferDecisions = stored.transferDecisions.map(row => isCopied(row) ? copiedRow(row) : row);
  if (stored.receiptReviews) stored.receiptReviews = stored.receiptReviews.map(row => isCopied(row) ? copiedRow(row) : row);
  return stored;
}
export type TransferDecision = CopiedRow & {
  txId: string; eventIndex: number; mode: "verify" | "follow_up"; note: string; savedAt: string; version: number;
  match?: { observation: import("../risk/types").TronTransferObservation; block: number; blockTime: number; receiptHash?: string };
};
export type CaseDocument = {
  transferDecisions?: TransferDecision[];
  /** Original solid receipts keyed by transaction ID, shared across reviewed events in this version. */
  eventReceiptSources?: Record<string, string>;
  title: string;
  notes: string;
  addresses: CaseAddress[];
  snapshots: CaseSnapshot[];
  deepChecks?: RiskReport[];
  receiptReviews?: import("./receipt-review").ReceiptReview[];
  tronReceipts?: { runId: string; txId: string; raw: string; savedAt: string; block: number; indexes: number[] }[];
  stoppedChecks?: import("./deep-check-jobs").StoppedCheck[];
  paths?: SavedCasePath[];
  /** Scheme runs the case cites (D1a): the fields of the export list and the sum of the last segment, never the run's data. */
  evidence?: import("@/core/evidence/run").RunEvidence[];
  conclusion?: CaseConclusion;
  /** A radar signal of a case saved before C2 (its id is the id of the signal now). */
  monitorAlert?: { id: string; at: string };
  /** Signals of the task the case was opened from (evidence kind `signal`, C2): the exact envelope text and its sum. */
  signals?: CaseSignal[];
  /** Legacy marker of the removed Travel Rule demo. Old versions keep it unchanged, stay read-only and still verify. */
  travelRuleDemo?: { transferId: string };
  positions: Record<string, CasePosition>;
  nodeViews?: CaseNodeViews;
  connectionColors?: import("./connection-colors").ConnectionColors;
  groups?: CaseNodeGroup[];
  nodeColors?: CaseNodeColors;
  annotations?: CaseAnnotation[];
  riskProfile?: import("./risk-preview").SavedRiskProfile;
  graphView?: CaseGraphView | null;
  /** The composition of the graph report (wave G2), saved with the version. */
  graphReport?: import("@/core/cases/graph-report").CaseGraphReport;
  creationDigest?: string;
  editReceipt?: { attemptId: string; version: number; digest: string };
  importedFrom?: { caseId: string; version: number };
};
/** The mark of a version that a status change copied before C1. Old versions keep it; nothing writes it now. */
export type LifecycleAction = "close" | "reopen" | "archive" | "restore";
/** `closed` is computed from `status` (20261217070000); the header fields come from wallet_cases since C1 (ADR-003). */
export type CaseListItem = { closed?: boolean; archived?: boolean; id: string; title: string; current_version: number; updated_at: string }
  & Partial<CaseHeader>;
export type CaseVersion = { lifecycle_action?: LifecycleAction | null; version: number; created_at: string };
/** `sha256`: the sum the database keeps for the text of this version (ADR-005). */
export type CaseView = { item: CaseListItem; version: number; versionCreatedAt: string; document: CaseDocument; history: CaseVersion[]; sha256?: string | null };

// Snapshots can overlap or retain only a sample of the hashes behind a reported total.
function keepLargerVolume(edge: GraphEdge, approximate: number | undefined, exact: bigint | undefined) {
  const amount = exact === undefined ? approximate : Number(exact) / (edge.asset === "BTC" ? 1e8 : 1e6);
  if (amount === undefined || !Number.isFinite(amount)) return;
  if (edge.volumeUnits !== undefined && exact !== undefined) {
    if (BigInt(edge.volumeUnits) >= exact) return;
  } else if (edge.volume !== undefined && (edge.volume > amount || (edge.volume === amount && exact === undefined))) return;
  edge.volume = amount;
  if (exact === undefined) delete edge.volumeUnits;
  else edge.volumeUnits = exact.toString();
}

export function placeCaseSnapshotTransfers(snapshots: CaseSnapshot[], addresses: CaseAddress[], focusHash?: string) {
  const hash = focusHash?.toLowerCase();
  const placed = new Set(addresses.filter(item => item.chain === "bitcoin").map(item => item.address));
  return snapshots.map(snapshot => {
    if (snapshot.chain !== "bitcoin") return snapshot;
    const matches = hash ? snapshot.graph.additionalBitcoinTransfers?.filter(row =>
      row.transactions.some(tx => tx.txId.toLowerCase() === hash)) : undefined;
    const peers = matches?.length ? new Set([...placed, ...matches.map(row => row.peer)]) : placed;
    const graph = placeBitcoinTransfers(snapshot.graph, peers, snapshot.checkedAt);
    return graph === snapshot.graph ? snapshot : { ...snapshot, graph };
  });
}

export function buildCaseGraph(document: Pick<CaseDocument, "addresses" | "snapshots" | "positions" | "deepChecks" | "paths">, focusHash?: string): ReportGraph {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const transactions = new Map<string, Map<string, { indexed?: GraphTransaction; plain?: GraphTransaction }>>();
  const addresses = new Set(document.addresses.map(entry => entry.address));
  function addAddress(address: string, type: GraphNode["type"]) {
    const id = `a:${address}`;
    if (!nodes.has(id)) nodes.set(id, { id, address, label: shortAddr(address), type, risk: "none", x: 0, y: 0 });
    return id;
  }

  function addEdge(input: GraphEdge) {
    const edge = reconciliation.eligibleEdge(input);
    if (!edge) return;
    const units = edge.kind === "transfer" ? graphVolumeUnits(edge) : undefined;
    if (edge.kind === "transfer" && edge.asset === "USDT" && (units ?? BigInt(0)) <= BigInt(0) && (edge.volume ?? 0) <= 0
      && !edge.transactions?.some(transaction => transaction.amount > 0)) return;
    const key = JSON.stringify([edge.kind, edge.source, edge.target, edge.asset, edge.kind === "transfer" ? null : edge.direction]);
    let merged = edges.get(key);
    if (!merged) {
      merged = { ...edge, id: `case-edge-${edges.size}` };
      if (edge.kind === "transfer") {
        delete merged.volume;
        delete merged.volumeUnits;
      }
      edges.set(key, merged);
    }
    if (edge.kind !== "transfer") return;
    let byTransaction = transactions.get(key);
    if (!byTransaction) {
      byTransaction = new Map();
      transactions.set(key, byTransaction);
    }
    for (const tx of edge.transactions ?? []) {
      if (edge.asset === "USDT" && tx.amount <= 0) continue;
      const hash = tx.txId.toLowerCase();
      const record = byTransaction.get(hash) ?? {};
      const kind = tx.indexedEvents?.length ? "indexed" : "plain";
      record[kind] = mergeGraphTransaction(record[kind], tx);
      byTransaction.set(hash, record);
    }
    keepLargerVolume(merged, edge.volume, units);
    merged.risky ||= edge.risky;
    if (edge.checkedAt && (!merged.checkedAt || edge.checkedAt > merged.checkedAt)) merged.checkedAt = edge.checkedAt;
  }

  for (const { address } of document.addresses) addAddress(address, "address");
  const graphs = [
    ...placeCaseSnapshotTransfers(document.snapshots, document.addresses, focusHash).map(snapshot => snapshot.graph),
    ...(document.deepChecks ?? []).filter(report => addresses.has(report.address)).map(report => buildGraph(report, document.addresses)),
  ];
  const reconciliation = reconcileGraphTransfers(graphs);
  const indexedHistory = new Map<string, NonNullable<ReportGraph["indexedHistory"]>[number]>();
  for (const graph of graphs) {
    for (const source of graph.indexedHistory ?? []) {
      indexedHistory.set(JSON.stringify([source.address, source.updatedAt]), source);
    }
    for (const node of graph.nodes) {
      const previous = nodes.get(node.id);
      if (!previous || node.type === "address" || node.risk === "high") {
        nodes.set(node.id, {
          ...node, type: previous?.type === "address" ? "address" : node.type,
          risk: previous?.risk === "high" ? "high" : node.risk,
        });
      }
    }
    for (const edge of graph.edges) addEdge(edge);
  }

  for (const path of document.paths ?? []) {
    for (const { from, to, txId, timestamp, amount, amountUnits, checkedAt } of path.hops) {
      const source = addAddress(from, "wallet");
      const target = addAddress(to, "wallet");
      addEdge({ id: "", source, target, asset: path.criteria?.asset ?? (path.chain === "bitcoin" ? "BTC" : "USDT"), kind: "transfer",
        direction: addresses.has(from) ? "out" : "in", checkedAt, volume: amount, transactions: [
          { txId, timestamp, amount, ...(amountUnits !== undefined && { amountUnits }) },
        ] });
    }
  }

  for (const [key, byTransaction] of transactions) {
    const edge = edges.get(key)!;
    const items = Array.from(byTransaction.values(), ({ indexed, plain }) =>
      plain ? mergeGraphTransaction(indexed, plain) : indexed!);
    edge.transactions = items.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0) || a.txId.localeCompare(b.txId));
    if (items.length) {
      const exact = graphTransactionsUnits(items, edge.asset);
      keepLargerVolume(edge, items.reduce((sum, tx) => sum + tx.amount, 0), exact);
    }
  }

  const categoryObservations = graphCategoryObservations(graphs);
  const assessments = graphAssessments(graphs);
  const transferWindows = graphTransferWindows(graphs);
  const columns = Math.min(6, Math.max(1, Math.ceil(Math.sqrt(nodes.size))));
  return {
    ...(reconciliation.conflicts.length && { tronTransferConflicts: reconciliation.conflicts }),
    ...(transferWindows.length && { transferWindows }),
    ...(categoryObservations.length > 0 && { categoryObservations }),
    ...(assessments.length > 0 && { assessments }),
    nodes: [...nodes.values()].map((node, index) => ({
      ...node,
      ...(document.positions[node.id] ?? { x: 110 + index % columns * 190, y: 90 + Math.floor(index / columns) * 130 }),
    })),
    edges: [...edges.values()],
    width: Math.max(1000, columns * 190),
    height: Math.max(620, Math.ceil(nodes.size / columns) * 130),
    ...(indexedHistory.size > 0 && { indexedHistory: [...indexedHistory.values()] }),
  };
}
