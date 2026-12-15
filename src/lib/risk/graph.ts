import type { Counterparty, EntityLink, RiskReport, TransactionEvidence } from "@/lib/risk/types";
import { TransferObservations, coveredUsdtUnits, USDT_CONTRACT, usdtFromUnits, usdtUnits } from "./usdt";
import type { CheckQuality } from "./check-quality";
import { graphVolumeUnits, type GraphAsset } from "./graph-transfer-filter";
import { aggregateCounterparties } from "./heuristics";

/**
 * Карта связей отчёта: проверяемый адрес → контрагенты, адрес → владелец → его связи и кошельки.
 * Чистая функция без сети и без языка: подписи связей переводит интерфейс.
 * Раскладка детерминированная — одна и та же на сайте (Cytoscape, preset) и в PDF (SVG).
 */

export type NodeType = "address" | "wallet" | "entity";
export type NodeRisk = "high" | "medium" | "low" | "none";

export interface GraphNode {
  id: string;
  type: NodeType;
  label: string;
  fullLabel?: string;
  /** Полный адрес кошелька — для ссылки на проверку */
  address?: string;
  /** Схема entity: Person, Company… */
  schema?: string;
  entityObservedAt?: string;
  risk: NodeRisk;
  x: number;
  y: number;
}

export type EdgeKind = "transfer" | "owner" | "wallet" | EntityLink["kind"];

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  direction?: "out" | "in";
  /** Объём перевода в единицах актива — толщина ребра */
  volume?: number;
  volumeUnits?: string;
  asset?: "USDT" | "TRX" | "BTC";
  risky?: boolean;
  transactions?: GraphTransaction[];
  checkedAt?: string;
}

export interface GraphTransaction {
  txId: string;
  timestamp?: number;
  amount: number;
  amountUnits?: string;
  eventCount?: number;
  indexedEvents?: { index: number; amountUnits: string }[];
}

export function savedQuality(report: RiskReport): CheckQuality {
  return {
    complete: report.complete, sources: report.sources?.map(({ id, status }) => ({ id, status })),
    history: report.facts?.historyStatus, count: report.facts?.transfersAnalyzed,
    first: report.facts?.windowFrom, last: report.facts?.windowTo, truncated: report.facts?.windowTruncated,
    period: report.historyPeriod,
  };
}

export type GraphBalance = { asset: "TRX" | "USDT" | "BTC"; amount: number };

function snapshotBalances(report: RiskReport): GraphBalance[] {
  const facts = report.facts;
  const amounts: [GraphBalance["asset"], number | undefined][] = report.chain === "bitcoin"
    ? [["BTC", facts?.btcBalance]] : [["TRX", facts?.trxBalance], ["USDT", facts?.usdtBalance]];
  return amounts.flatMap(([asset, amount]) =>
    typeof amount === "number" && Number.isFinite(amount) && amount >= 0 ? [{ asset, amount }] : []);
}

export type GraphAssessment = Pick<RiskReport, "address" | "chain" | "generatedAt" | "methodologyVersion"> & {
  level?: RiskReport["level"];
  quality?: CheckQuality;
  balances?: GraphBalance[];
  score: number | null;
  complete?: boolean;
};

export function reportGraphAssessment(report: RiskReport): GraphAssessment | undefined {
  const { address, chain, level, generatedAt, methodologyVersion, complete, score, verdict } = report;
  if (!Number.isFinite(Date.parse(generatedAt)) ||
      (verdict !== "insufficient" && (!Number.isFinite(score) || score < 0 || score > 100))) return;
  return { address, chain, level, generatedAt, methodologyVersion, complete, quality: savedQuality(report),
    balances: snapshotBalances(report), score: verdict === "insufficient" ? null : score };
}

export function graphAssessments(graphs: readonly ReportGraph[]) {
  const latest = new Map<string, GraphAssessment>();
  for (const graph of graphs) {
    for (const assessment of graph.assessments ?? []) {
      const key = assessment.chain + ":" + assessment.address;
      const previous = latest.get(key);
      if (!previous || Date.parse(assessment.generatedAt) > Date.parse(previous.generatedAt)) latest.set(key, assessment);
    }
  }
  return [...latest.values()];
}

export type CounterpartyCategory = "ofac" | "frozen" | "service";
export type GraphCategoryObservation = { address: string; category: CounterpartyCategory; observedAt?: string };

function reportCategories(report: RiskReport) {
  const observed = new Map<string, GraphCategoryObservation>();
  const add = (address: string, category: CounterpartyCategory) => {
    observed.set(address + ":" + category, { address, category, observedAt: report.generatedAt });
  };
  for (const party of report.counterparties) {
    if (party.flags.includes("OFAC_SDN")) add(party.address, "ofac");
    if (report.chain === "tron" && party.flags.includes("USDT_FROZEN")) add(party.address, "frozen");
    if (party.serviceLabels?.length) add(party.address, "service");
  }
  for (const flag of report.flags) {
    if (flag.code === "OFAC_SDN_MATCH") add(report.address, "ofac");
    if (flag.code === "USDT_FROZEN" && report.chain === "tron") add(report.address, "frozen");
    if (flag.code === "SERVICE_MATCH") add(report.address, "service");
    for (const evidence of flag.evidence ?? []) {
      if (flag.code === "OFAC_COUNTERPARTY" && evidence.kind === "ofac") add(evidence.address, "ofac");
      if (flag.code === "FROZEN_COUNTERPARTY" && evidence.kind === "tether" && report.chain === "tron") add(evidence.address, "frozen");
      if (flag.code === "SERVICE_COUNTERPARTY" && evidence.kind === "service") add(evidence.address, "service");
    }
  }
  return [...observed.values()];
}

// Each label describes a historical observation in the included reports.
export function graphCategoryObservations(graphs: readonly ReportGraph[]) {
  const latest = new Map<string, GraphCategoryObservation>();
  for (const graph of graphs) for (const observation of graph.categoryObservations ?? []) {
    const key = observation.address + ":" + observation.category;
    const previous = latest.get(key);
    const time = Date.parse(observation.observedAt ?? "");
    const previousTime = Date.parse(previous?.observedAt ?? "");
    if (!previous || Number.isFinite(time) && (!Number.isFinite(previousTime) || time > previousTime)) latest.set(key, observation);
  }
  return [...latest.values()];
}

type BitcoinPeerTransfer = {
  peer: string;
  direction: "in" | "out";
  transactions: GraphTransaction[];
  label?: string;
  risky?: boolean;
};

export type GraphTransferWindow = { address: string; checkedAt: string; scanned: number;
  nativeStatus: "checked" | "partial" | "error"; hasMore: boolean; usdtUnavailable: boolean };

export function graphTransferWindows(graphs: readonly ReportGraph[]) {
  const windows = new Map<string, GraphTransferWindow>();
  for (const graph of graphs) for (const item of graph.transferWindows ?? []) {
    windows.set(item.address + ":" + item.checkedAt, item);
  }
  return [...windows.values()];
}

export interface ReportGraph {
  tronTransferConflicts?: RiskReport["tronTransferConflicts"];
  transferWindows?: GraphTransferWindow[];
  additionalBitcoinTransfers?: BitcoinPeerTransfer[];
  categoryObservations?: GraphCategoryObservation[];
  assessments?: GraphAssessment[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  width: number;
  height: number;
  indexedHistory?: { address: string; updatedAt: string }[];
}

/** One transaction can involve several visible connections to the monitored address. */
export function graphAlertTransfers(edges: readonly GraphEdge[], address: string, chain: RiskReport["chain"], hashes: readonly string[]) {
  const node = "a:" + address;
  const asset = chain === "bitcoin" ? "BTC" : "USDT";
  const matches = new Map(hashes.map(hash => [hash.toLowerCase(), new Map<string, { edge: GraphEdge; txId: string }>()]));
  if (!matches.size) return matches;
  for (const edge of edges) {
    if (edge.kind !== "transfer" || edge.asset !== asset || (edge.source !== node && edge.target !== node)) continue;
    for (const { txId } of edge.transactions ?? []) matches.get(txId.toLowerCase())?.set(edge.id, { edge, txId });
  }
  return matches;
}

export function graphNodeTransfers(node: string, edges: readonly GraphEdge[]) {
  const peers = new Set<string>();
  const hashes = new Set<string>();
  const indexedEvents = new Set<string>();
  const unindexedHashes = new Set<string>();
  const links = [];
  for (const edge of edges) {
    if (edge.kind !== "transfer" || (edge.source !== node && edge.target !== node)) continue;
    const outgoing = edge.source === node;
    const peer = outgoing ? edge.target : edge.source;
    const direction = peer === node ? "self" : outgoing ? "out" : "in";
    if (peer !== node) peers.add(peer);
    for (const transaction of edge.transactions ?? []) {
      const hash = transaction.txId.toLowerCase();
      hashes.add((edge.asset === "BTC" ? "bitcoin:" : edge.asset ? "tron:" : "unknown:") + hash);
      if (edge.asset === "USDT") {
        for (const event of transaction.indexedEvents ?? []) indexedEvents.add(hash + ":" + event.index);
        if (!transaction.indexedEvents?.length || (transaction.eventCount ?? 0) > transaction.indexedEvents.length) unindexedHashes.add(hash);
      }
    }
    links.push({ edge, peer, direction });
  }
  return { peers: peers.size, hashes: hashes.size, indexedEvents: indexedEvents.size, unindexedHashes: unindexedHashes.size, links };
}

export const GRAPH_LIMITS = { counterparties: 8, links: 8, wallets: 4 };
export const TRON_VISIBLE_COUNTERPARTIES = 20;

const addressId = (address: string) => `a:${address}`;

export const shortAddr = (a: string) => `${a.slice(0, 5)}…${a.slice(-5)}`;
const clip = (s: string, n = 26) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Точки на дуге окружности: from/to — углы в градусах (0 = вправо, по часовой). */
function arc(cx: number, cy: number, r: number, n: number, from: number, to: number) {
  if (n === 0) return [];
  const step = n === 1 ? 0 : (to - from) / (n - 1);
  const start = n === 1 ? (from + to) / 2 : from;
  return Array.from({ length: n }, (_, i) => {
    const a = ((start + step * i) * Math.PI) / 180;
    return { x: Math.round(cx + r * Math.cos(a)), y: Math.round(cy + r * Math.sin(a)) };
  });
}

function graphCounterparties(report: RiskReport, placed: ReadonlySet<string> | null) {
  if (report.chain === "bitcoin") {
    const ranked = report.counterparties.filter(party => party.address !== report.address);
    const peers = new Map(ranked.slice(0, GRAPH_LIMITS.counterparties).map(party => [party.address, party]));
    if (placed?.size === 0) return [...peers.values()];
    const known = new Map(ranked.map(party => [party.address, party]));
    // BTC input/output co-occurrence alone does not establish who paid whom.
    for (const tx of report.evidence ?? []) {
      if (tx.asset !== "BTC") continue;
      for (const { from, to, amount } of attributedTransfers(tx)) {
        const peer = from === report.address ? to : to === report.address ? from : undefined;
        if (!peer || peer === report.address || (placed && !placed.has(peer)) || peers.has(peer) || !Number.isFinite(amount) || amount <= 0) continue;
        peers.set(peer, known.get(peer) ?? { address: peer, flags: [], inUsdt: 0, outUsdt: 0, txCount: 0, firstSeen: 0, lastSeen: 0 });
      }
    }
    return [...peers.values()];
  }
  const parties = new Map(report.counterparties.filter(party => party.address !== USDT_CONTRACT)
    .map(party => [party.address, party]));
  const sanctioned = new Set(report.flags.flatMap(flag => flag.code === "OFAC_COUNTERPARTY"
    ? (flag.evidence ?? []).flatMap(item => item.kind === "ofac" ? [item.address] : []) : []));
  const savedTransfers = (report.evidence ?? []).flatMap(tx => tx.asset === "USDT"
    ? attributedTransfers(tx).map(leg => ({
      ...leg, txId: tx.txId, timestamp: tx.timestamp ?? 0, amountUnits: tx.amountUnits,
    })) : []);
  for (const party of aggregateCounterparties(report.address, savedTransfers)) {
    if (parties.has(party.address) || party.address === USDT_CONTRACT) continue;
    if (sanctioned.has(party.address)) party.flags.push("OFAC_SDN");
    parties.set(party.address, party);
  }
  return [...parties.values()].filter(party => party.inUsdt > 0 || party.outUsdt > 0)
    .sort((a, b) => b.inUsdt + b.outUsdt - (a.inUsdt + a.outUsdt) || a.address.localeCompare(b.address));
}

// Native TRX and TRC20 transfers can share both endpoints. Keep separate edges and exact base units.
function nativeGraphTransfers(report: RiskReport): GraphEdge[] {
  const links = new Map<string, { edge: GraphEdge; rows: Map<string, GraphTransaction>; units: bigint }>();
  const seen = new Set<string>();
  for (const tx of report.nativeTrxHistory?.transfers ?? []) {
    if (tx.from !== report.address && tx.to !== report.address) continue;
    if (!/^\d{1,81}$/.test(tx.units)) continue;
    const units = BigInt(tx.units);
    const hash = tx.txId.toLowerCase();
    const contract = hash + ":" + tx.contractIndex;
    if (units === BigInt(0) || seen.has(contract)) continue;
    seen.add(contract);
    const id = `trx:${tx.from}:${tx.to}`;
    let link = links.get(id);
    if (!link) {
      link = { edge: { id, kind: "transfer", asset: "TRX", source: addressId(tx.from), target: addressId(tx.to),
        direction: tx.from === report.address ? "out" : "in", checkedAt: report.generatedAt }, rows: new Map(), units: BigInt(0) };
      links.set(id, link);
    }
    const previous = link.rows.get(hash);
    const amount = BigInt(previous?.amountUnits ?? "0") + units;
    link.rows.set(hash, { txId: hash, timestamp: tx.timestamp, amountUnits: amount.toString(),
      eventCount: (previous?.eventCount ?? 0) + 1, amount: Number(amount) / 1e6 });
    link.units += units;
  }
  return [...links.values()].map(({ edge, rows, units }) => ({
    ...edge, transactions: [...rows.values()], volumeUnits: units.toString(), volume: Number(units) / 1e6,
  }));
}

export function buildGraph(report: RiskReport, caseAddresses: readonly { address: string; chain: RiskReport["chain"] }[] = []): ReportGraph {
  const W = 1000;
  const H = 620;
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  const entity = report.entity;

  const center = entity ? { x: 300, y: H / 2 } : { x: W / 2, y: H / 2 };
  const rootId = `a:${report.address}`;
  nodes.push({
    id: rootId,
    type: "address",
    label: report.flags.find((f) => f.code === "SERVICE_MATCH")?.params.name || shortAddr(report.address),
    address: report.address,
    risk: report.verdict === "insufficient" ? "none" : report.level,
    ...center,
  });
  seen.add(report.address);

  /* контрагенты: слева от адреса, если есть владелец, иначе по кругу */
  const placed = new Set(caseAddresses.filter(item => item.chain === report.chain).map(item => item.address));
  const cps = graphCounterparties(report, placed).filter(c => !seen.has(c.address));
  const initialCount = Math.min(cps.length, TRON_VISIBLE_COUNTERPARTIES);
  const cpPos = entity ? arc(center.x, center.y, 215, initialCount, 105, 255)
    : arc(center.x, center.y, 235, initialCount, -90, 270 - 360 / Math.max(initialCount, 1));
  cps.forEach((c, i) => {
    const id = `a:${c.address}`;
    seen.add(c.address);
    const risky = c.flags.includes("OFAC_SDN") || c.flags.includes("USDT_FROZEN");
    const overflow = i - initialCount;
    const point = cpPos[i] ?? { x: 90 + overflow % 7 * 135, y: H + 70 + Math.floor(overflow / 7) * 100 };
    nodes.push({ id, type: "wallet", label: c.serviceLabels?.join("; ") || shortAddr(c.address), address: c.address, risk: risky ? "high" : "none", ...point });
  });
  edges.push(...buildTransferEdges(report, cps));
  if (report.chain === "tron" && report.nativeTrxHistory?.transfers.length) {
    const native = nativeGraphTransfers(report);
    const totals = new Map<string, bigint>();
    for (const edge of native) {
      const peer = (edge.source === rootId ? edge.target : edge.source).slice(2);
      totals.set(peer, (totals.get(peer) ?? BigInt(0)) + BigInt(edge.volumeUnits!));
    }
    const peers = [...totals.keys()].filter(peer => !seen.has(peer)).sort((a, b) => {
      const left = totals.get(a)!, right = totals.get(b)!;
      return left === right ? a.localeCompare(b) : left > right ? -1 : 1;
    });
    const count = Math.min(TRON_VISIBLE_COUNTERPARTIES, peers.length);
    const points = arc(center.x, center.y, cps.length ? 330 : 235, count, -85, 275 - 360 / Math.max(count, 1));
    for (const [index, address] of peers.entries()) {
      seen.add(address);
      const overflow = Math.max(cps.length - initialCount, 0) + index - count;
      const point = points[index] ?? { x: 90 + overflow % 7 * 135, y: H + 70 + Math.floor(overflow / 7) * 100 };
      nodes.push({ id: addressId(address), address, type: "wallet", label: shortAddr(address), risk: "none", ...point });
    }
    edges.push(...native);
  }


  /* владелец справа: его кошельки — дугой сверху, связанные лица и организации — столбцом справа */
  if (entity) {
    const ex = 600;
    const ey = H / 2;
    const eid = `e:${entity.id}`;
    const sanctioned = entity.topics.some((t) => t.startsWith("sanction"));
    nodes.push({ id: eid, type: "entity", label: clip(entity.name), fullLabel: entity.name, entityObservedAt: report.generatedAt, schema: entity.schema, risk: sanctioned ? "high" : "medium", x: ex, y: ey });
    edges.push({ id: `o:${entity.id}`, source: rootId, target: eid, kind: "owner" });

    // контрагент, который сам оказался кошельком того же владельца, — соединяем с владельцем
    for (const w of entity.wallets) {
      if (w.address !== report.address && seen.has(w.address)) {
        edges.push({ id: `w:${w.address}`, source: eid, target: `a:${w.address}`, kind: "wallet" });
      }
    }

    const wallets = entity.wallets.filter((w) => !seen.has(w.address)).slice(0, GRAPH_LIMITS.wallets);
    const wPos = arc(ex, ey, 215, wallets.length, -145, -35);
    wallets.forEach((w, i) => {
      const id = `a:${w.address}`;
      seen.add(w.address);
      nodes.push({ id, type: "wallet", label: shortAddr(w.address), address: w.address, risk: sanctioned ? "high" : "none", ...wPos[i] });
      edges.push({ id: `w:${w.address}`, source: eid, target: id, kind: "wallet" });
    });

    const links = entity.links.filter((l) => !seen.has(`e:${l.entity.id}`)).slice(0, GRAPH_LIMITS.links);
    const top = wallets.length ? 170 : 70;
    const bottom = H - 50;
    const step = links.length > 1 ? Math.min(70, (bottom - top) / (links.length - 1)) : 0;
    const startY = links.length > 1 ? (top + bottom) / 2 - (step * (links.length - 1)) / 2 : (top + bottom) / 2;
    links.forEach((l, j) => {
      const id = `e:${l.entity.id}`;
      seen.add(id);
      nodes.push({ id, type: "entity", label: clip(l.entity.name), fullLabel: l.entity.name, entityObservedAt: report.generatedAt, schema: l.entity.schema, risk: "none", x: 870, y: Math.round(startY + step * j) });
      edges.push({ id: `l:${l.entity.id}:${l.kind}:${l.direction}`, source: eid, target: id, kind: l.kind, direction: l.direction });
    });
  }

  const indexedHistory = report.facts?.indexedHistory;
  const assessment = reportGraphAssessment(report);
  const categoryObservations = reportCategories(report);
  const nativeHistory = report.nativeTrxHistory;
  return { nodes, edges, width: W, height: H,
    ...(report.tronTransferConflicts?.length && { tronTransferConflicts: report.tronTransferConflicts }),
    ...(nativeHistory && { transferWindows: [{ address: report.address, checkedAt: report.generatedAt, scanned: nativeHistory.scanned,
      hasMore: nativeHistory.hasMore, nativeStatus: nativeHistory.status, usdtUnavailable: report.facts.historyStatus === "error" && !indexedHistory }] }),
    ...(categoryObservations.length && { categoryObservations }),
    ...(assessment && { assessments: [assessment] }),
    ...(indexedHistory && { indexedHistory: [{ address: report.address, updatedAt: indexedHistory.updatedAt }] }),
  };
}

// A case can gain another address after its first report is attached, even offline.
export function buildCaseReportGraph(report: RiskReport): ReportGraph {
  const graph = buildGraph(report);
  if (report.chain !== "bitcoin") return graph;
  const visible = new Set(report.counterparties.filter(p => p.address !== report.address)
    .slice(0, GRAPH_LIMITS.counterparties).map(p => p.address));
  const others = graphCounterparties(report, null).filter(p => !visible.has(p.address));
  if (!others.length) return graph;
  const labels = new Map(others.map(p => [p.address, p.serviceLabels?.join("; ")]));
  const additionalBitcoinTransfers: BitcoinPeerTransfer[] = [];
  for (const edge of buildTransferEdges(report, others)) {
    if (!edge.direction || !edge.transactions?.length) continue;
    const peer = (edge.direction === "out" ? edge.target : edge.source).slice(2);
    const label = labels.get(peer);
    additionalBitcoinTransfers.push({ peer, direction: edge.direction, transactions: edge.transactions,
      ...(label && { label }), ...(edge.risky && { risky: true }) });
  }
  return additionalBitcoinTransfers.length ? { ...graph, additionalBitcoinTransfers } : graph;
}

export function placeBitcoinTransfers(graph: ReportGraph, placed: ReadonlySet<string>, checkedAt: string): ReportGraph {
  const reserve = graph.additionalBitcoinTransfers;
  if (!reserve?.length || !reserve.some(row => placed.has(row.peer))) return graph;
  const root = graph.nodes.find(node => node.type === "address");
  if (!root?.address || !placed.has(root.address)) return graph;
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const edges = [...graph.edges];
  const remaining: BitcoinPeerTransfer[] = [];
  for (const row of reserve) {
    if (!placed.has(row.peer)) {
      remaining.push(row);
      continue;
    }
    const id = addressId(row.peer);
    if (!nodes.has(id)) nodes.set(id, { id, address: row.peer, type: "wallet", label: row.label || shortAddr(row.peer),
      risk: row.risky ? "high" : "none", x: root.x, y: root.y });
    const outgoing = row.direction === "out";
    const from = outgoing ? root.address : row.peer;
    const to = outgoing ? row.peer : root.address;
    const sats = row.transactions.reduce((sum, tx) => sum + BigInt(Math.round(tx.amount * 1e8)), BigInt(0));
    edges.push({ id: `t:${from}:${to}`, source: addressId(from), target: addressId(to), asset: "BTC", kind: "transfer",
      direction: row.direction, volume: Number(sats) / 1e8, volumeUnits: sats.toString(),
      transactions: row.transactions, risky: !!row.risky, checkedAt });
  }
  const expanded = { ...graph, nodes: [...nodes.values()], edges };
  if (remaining.length) expanded.additionalBitcoinTransfers = remaining;
  else delete expanded.additionalBitcoinTransfers;
  return expanded;
}

export function attributedTransfers(tx: TransactionEvidence) {
  return tx.attribution === "direct" && tx.asset === "USDT" && tx.from.length === 1 && tx.to.length === 1
    ? [{ from: tx.from[0], to: tx.to[0], amount: tx.amount }]
    : tx.transfers ?? [];
}

function buildTransferEdges(report: RiskReport, counterparties: Counterparty[]): GraphEdge[] {
  const asset = report.chain === "bitcoin" ? "BTC" : "USDT";
  const roundAmount = (amount: number) => Number(amount.toFixed(asset === "BTC" ? 8 : 6));
  const links = new Map<string, Map<string, GraphTransaction>>();
  const included = new Set(counterparties.map(party => party.address));
  const edgeId = (from: string, to: string) => `t:${from}:${to}`;
  for (const tx of report.evidence ?? []) {
    if (tx.asset !== asset) continue;
    for (const { from, to, amount } of attributedTransfers(tx)) {
      if (!Number.isFinite(amount) || amount <= 0 || from === to
        || (from === report.address ? !included.has(to) : to !== report.address || !included.has(from))) continue;
      const id = edgeId(from, to);
      let byTransaction = links.get(id);
      if (!byTransaction) {
        byTransaction = new Map();
        links.set(id, byTransaction);
      }
      const previous = byTransaction.get(tx.txId);
      const item = previous ?? { txId: tx.txId, timestamp: tx.timestamp, amount: 0 };
      if (asset === "USDT" && tx.amountUnits !== undefined) {
        const indexed = tx.eventIndex === undefined ? undefined : { index: tx.eventIndex, amountUnits: tx.amountUnits };
        if (indexed && item.indexedEvents?.some(event => event.index === indexed.index)) continue;
        const units = usdtUnits(item) + usdtUnits({ amount, amountUnits: tx.amountUnits });
        item.amountUnits = units.toString();
        item.amount = usdtFromUnits(units);
        if (!previous || item.eventCount !== undefined) item.eventCount = (item.eventCount ?? 0) + 1;
        if (indexed && (!previous || item.indexedEvents)) item.indexedEvents = [...item.indexedEvents ?? [], indexed];
        else delete item.indexedEvents;
      } else {
        item.amount += amount;
        delete item.eventCount;
        delete item.amountUnits;
        delete item.indexedEvents;
      }
      byTransaction.set(tx.txId, item);
    }
  }
  const result: GraphEdge[] = [];
  for (const party of counterparties) {
    const risky = party.flags.includes("OFAC_SDN") || party.flags.includes("USDT_FROZEN");
    const directions = [
      { from: party.address, to: report.address, direction: "in", volume: asset === "BTC" ? party.btcIn ?? 0 : party.inUsdt },
      { from: report.address, to: party.address, direction: "out", volume: asset === "BTC" ? party.btcOut ?? 0 : party.outUsdt },
    ] as const;
    for (const { from, to, direction, volume } of directions) {
      const id = edgeId(from, to);
      const transactions = [...(links.get(id)?.values() ?? [])].map(tx => ({ ...tx, amount: roundAmount(tx.amount) }));
      if (volume <= 0 && transactions.length === 0) continue;
      result.push({
        id, source: addressId(from), target: addressId(to), kind: "transfer", direction, asset, risky,
        volume: roundAmount(volume || transactions.reduce((sum, tx) => sum + tx.amount, 0)), transactions, checkedAt: report.facts?.indexedHistory?.updatedAt ?? report.generatedAt,
      });
    }
  }
  return result;
}

/** A log index identifies one USDT transfer across all snapshots, including opposing views of an address. */
export function reconcileGraphTransfers(graphs: readonly ReportGraph[]) {
  const records = new TransferObservations();
  for (const graph of graphs) {
    for (const issue of graph.tronTransferConflicts ?? []) {
      for (const row of issue.observations) records.add(issue.txId, issue.eventIndex, row);
    }
    for (const edge of graph.edges) {
      if (edge.asset !== "USDT" || edge.kind !== "transfer") continue;
      for (const tx of edge.transactions ?? []) for (const event of tx.indexedEvents ?? []) {
        records.add(tx.txId.toLowerCase(), event.index, { source: "snapshot", checkedAt: edge.checkedAt,
          from: edge.source.slice(2), to: edge.target.slice(2), amountUnits: event.amountUnits, timestamp: tx.timestamp });
      }
    }
  }
  const conflicts = records.conflicts();
  const hashes = new Set(conflicts.map(issue => issue.txId));
  const pairs = new Set(conflicts.flatMap(issue => issue.observations.map(row => JSON.stringify(["a:" + row.from, "a:" + row.to]))));
  function eligibleEdge(edge: GraphEdge): GraphEdge | undefined {
    if (!hashes.size || edge.asset !== "USDT" || edge.kind !== "transfer") return edge;
    if (!pairs.has(JSON.stringify([edge.source, edge.target])) && !edge.transactions?.some(tx => hashes.has(tx.txId.toLowerCase()))) return edge;
    // A legacy aggregate cannot prove how much of a disputed transaction it contains.
    const transactions: GraphTransaction[] = [];
    for (const tx of edge.transactions ?? []) {
      const txId = tx.txId.toLowerCase();
      if (!hashes.has(txId)) { transactions.push(tx); continue; }
      const events = tx.indexedEvents?.filter(event => records.accepts({ txId, eventIndex: event.index }));
      if (!events?.length) continue;
      const units = events.reduce((total, event) => total + BigInt(event.amountUnits), BigInt(0));
      transactions.push({ ...tx, indexedEvents: events, eventCount: events.length, amountUnits: units.toString(), amount: usdtFromUnits(units) });
    }
    if (!transactions.length) return;
    const units = transactions.reduce((total, tx) => total + usdtUnits(tx), BigInt(0));
    return { ...edge, transactions, volumeUnits: units.toString(), volume: usdtFromUnits(units) };
  }
  return { conflicts, eligibleEdge };
}

export function mergeGraphTransaction(previous: GraphTransaction | undefined, next: GraphTransaction): GraphTransaction {
  if (!previous) return next;
  if (!previous.indexedEvents || !next.indexedEvents) {
    if (next.amountUnits && previous.amountUnits && /^\d{1,81}$/.test(next.amountUnits) && /^\d{1,81}$/.test(previous.amountUnits)) {
      const left = BigInt(previous.amountUnits), right = BigInt(next.amountUnits);
      if (left !== right) return right > left ? next : previous;
    }
    if (next.amount !== previous.amount) return next.amount > previous.amount ? next : previous;
    if (next.indexedEvents || (!previous.amountUnits && next.amountUnits)) return next;
    if (!previous.indexedEvents && previous.eventCount === undefined && next.eventCount !== undefined) return next;
    return previous;
  }
  const events = new Map(previous.indexedEvents.map(event => [event.index, event]));
  for (const event of next.indexedEvents) {
    if (!events.has(event.index)) events.set(event.index, event);
  }
  if (events.size === previous.indexedEvents.length) return previous;
  const indexedEvents = [...events.values()].sort((a, b) => a.index - b.index);
  const units = indexedEvents.reduce((total, event) => total + BigInt(event.amountUnits), BigInt(0));
  return { ...previous, indexedEvents, eventCount: indexedEvents.length, amount: usdtFromUnits(units), amountUnits: units.toString() };
}

export function canExpandAddress(graph: ReportGraph, address: string): boolean {
  const id = addressId(address);
  return graph.nodes.some(node => node.id === id && node.type === "wallet")
    && graph.edges.some(edge => edge.kind === "transfer" && (edge.source === id || edge.target === id));
}

/** Merge a first-hop overlay without replacing data or positions from the original snapshot. */
export function expandGraph(graph: ReportGraph, branch: ReportGraph, address: string): ReportGraph {
  const parent = graph.nodes.find(node => node.id === addressId(address));
  const root = graph.nodes.find(node => node.type === "address");
  if (!parent || !root) return graph;
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const reconciliation = reconcileGraphTransfers([graph, branch]);
  const eligibleEdges = (items: GraphEdge[]) => items.map(reconciliation.eligibleEdge).filter((edge): edge is GraphEdge => Boolean(edge));
  const edges = new Map(eligibleEdges(graph.edges).map(edge => [edge.id, edge]));
  const transfers = eligibleEdges(branch.edges.filter(edge => edge.kind === "transfer" && edge.source !== root.id && edge.target !== root.id));
  const neighborIds = new Set(transfers.flatMap(edge => [edge.source, edge.target]));
  const neighbors = branch.nodes.filter(node => neighborIds.has(node.id) && !nodes.has(node.id));
  const angle = Math.atan2(parent.y - root.y, parent.x - root.x) * 180 / Math.PI;
  const positions = arc(parent.x, parent.y, 225, neighbors.length, angle - 55, angle + 55);
  neighbors.forEach((node, i) => nodes.set(node.id, { ...node, ...positions[i] }));
  for (const edge of transfers) {
    if (!edges.has(edge.id) && nodes.has(edge.source) && nodes.has(edge.target)) edges.set(edge.id, edge);
  }
  const indexedHistory = [
    ...graph.indexedHistory ?? [],
    ...branch.indexedHistory?.filter(row => !graph.indexedHistory?.some(item =>
      item.address === row.address && item.updatedAt === row.updatedAt)) ?? [],
  ];
  const categoryObservations = graphCategoryObservations([graph, branch]);
  const assessments = graphAssessments([graph, branch]);
  const transferWindows = graphTransferWindows([graph, branch]);
  return { ...graph, nodes: [...nodes.values()], edges: [...edges.values()],
    ...(reconciliation.conflicts.length && { tronTransferConflicts: reconciliation.conflicts }),
    ...(transferWindows.length && { transferWindows }),
    ...(categoryObservations.length && { categoryObservations }),
    ...(assessments.length > 0 && { assessments }),
    ...(indexedHistory.length > 0 && { indexedHistory }),
  };
}

export function filterGraph(graph: ReportGraph, direction: "all" | "in" | "out", riskOnly: boolean): ReportGraph {
  if (direction === "all" && !riskOnly) return graph;
  const edges = graph.edges.filter(edge => edge.kind === "transfer"
    ? (direction === "all" || edge.direction === direction) && (!riskOnly || edge.risky)
    : direction === "all" && !riskOnly);
  const endpoints = new Set(edges.flatMap(edge => [edge.source, edge.target]));
  return { ...graph, edges, nodes: graph.nodes.filter(node => node.type === "address" || endpoints.has(node.id)) };
}

export function tronEdgeUnits(edge: GraphEdge): bigint {
  const volume = edge.volume ?? 0;
  if (edge.volumeUnits !== undefined) return usdtUnits({ amount: volume, amountUnits: edge.volumeUnits });
  return coveredUsdtUnits(volume, edge.transactions) ?? usdtUnits({ amount: volume });
}

export function rankGraphCounterparties<A extends GraphAsset>(graph: ReportGraph, asset: A) {
  const roots = new Set(graph.nodes.filter(node => node.type === "address").map(node => node.id));
  const wallets = new Map(graph.nodes.flatMap(node => node.type === "wallet" && node.address ? [[node.id, node.address] as const] : []));
  const amounts = new Map<string, bigint>();
  const ranked = [];
  for (const edge of graph.edges) {
    if (edge.kind !== "transfer" || edge.asset !== asset) continue;
    const peer = roots.has(edge.source) ? edge.target : roots.has(edge.target) ? edge.source : undefined;
    if (!peer || !wallets.has(peer)) continue;
    const amount = asset === "BTC" ? graphVolumeUnits(edge) ?? BigInt(0) : tronEdgeUnits(edge);
    if (amount > BigInt(0)) amounts.set(peer, (amounts.get(peer) ?? BigInt(0)) + amount);
  }
  for (const [id, amount] of amounts) ranked.push({ id, address: wallets.get(id)!, amount, asset });
  return ranked.sort((a, b) => a.amount === b.amount ? a.address.localeCompare(b.address) : a.amount > b.amount ? -1 : 1);
}

export function rankTronCounterparties(graph: ReportGraph, asset: "USDT" | "TRX" = "USDT") {
  return rankGraphCounterparties(graph, asset);
}

export function visibleTronGraph(graph: ReportGraph, hidden: ReadonlySet<string>): ReportGraph {
  if (!hidden.size) return graph;
  return { ...graph, nodes: graph.nodes.filter(node => !hidden.has(node.id)),
    edges: graph.edges.filter(edge => !hidden.has(edge.source) && !hidden.has(edge.target)) };
}
