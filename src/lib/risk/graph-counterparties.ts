import type { CaseAnnotation } from "../cases/annotations";
import { savedFlowUsd } from "../cases/transfer-estimate";
import type { GraphEdge, CounterpartyCategory, GraphCategoryObservation, graphNodeTransfers } from "./graph";
import { graphTxTime } from "./graph-timeline";
import { graphConnectionCount, graphVolumeUnits } from "./graph-transfer-filter";

export const categoryNames: Record<CounterpartyCategory, { ru: string; en: string }> = {
  ofac: { ru: "OFAC SDN", en: "OFAC SDN" },
  frozen: { ru: "Заморозка USDT", en: "USDT freeze" },
  service: { ru: "Метка сервиса", en: "Service label" },
};

type Flow = { edges: GraphEdge[]; units?: bigint; valuation?: ReturnType<typeof savedFlowUsd> };
export type PeerOrder = "activity" | "transfers" | "hashes" | "sent" | "received" | "address";
type PeerTransfer = { edge: GraphEdge; hash: string; time?: number };
export type Peer = {
  id: string; asset: GraphEdge["asset"]; currency?: "USD"; sent: Flow; received: Flow;
  count?: { count: number; exact: boolean }; hashes: number; monthly: Map<number | null, PeerTransfer[]>; first?: number; last?: number;
};

// Only the transfer links displayed for this node contribute to these totals.
export function graphNodeActivity(links: ReturnType<typeof graphNodeTransfers>["links"]) {
  type Total = { direction: string; asset: GraphEdge["asset"]; units: bigint | undefined };
  const totals = new Map<string, Total>();
  let first: number | undefined;
  let last: number | undefined;
  for (const { edge, direction } of links) {
    const key = direction + ":" + (edge.asset ?? "");
    const total = totals.get(key) ?? { direction, asset: edge.asset, units: BigInt(0) };
    const units = graphVolumeUnits(edge);
    total.units = total.units !== undefined && units !== undefined ? total.units + units : undefined;
    totals.set(key, total);
    for (const tx of edge.transactions ?? []) {
      const time = graphTxTime(tx);
      if (time === undefined) continue;
      first = Math.min(first ?? time, time);
      last = Math.max(last ?? time, time);
    }
  }
  return { totals: [...totals.values()], first, last };
}

export function observationsByPeer(observations: readonly GraphCategoryObservation[]) {
  const byPeer = new Map<string, GraphCategoryObservation[]>();
  for (const item of observations) {
    const key = "a:" + item.address;
    const items = byPeer.get(key) ?? [];
    items.push(item);
    byPeer.set(key, items);
  }
  return byPeer;
}

export function directCounterpartyGroups(links: ReturnType<typeof graphNodeTransfers>["links"], direction: "in" | "out",
  observations: readonly GraphCategoryObservation[], usdAnnotations?: readonly CaseAnnotation[]) {
  const byPeer = observationsByPeer(observations);
  type Group = { categories: GraphCategoryObservation["category"][]; units?: bigint;
    links: { edge: GraphEdge; peer: string; observations: GraphCategoryObservation[]; valuation?: ReturnType<typeof savedFlowUsd> }[] };
  const byAsset = new Map<GraphEdge["asset"] | "USD", Map<string, Group>>();
  for (const link of links) {
    if (link.direction !== direction) continue;
    const { edge, peer } = link;
    const saved = byPeer.get(peer) ?? [];
    const categories = [...new Set(saved.map(item => item.category))].sort();
    const asset = usdAnnotations ? "USD" : edge.asset;
    const groups = byAsset.get(asset) ?? new Map<string, Group>();
    const key = categories.join("+");
    const group: Group = groups.get(key) ?? { categories, units: usdAnnotations ? undefined : BigInt(0), links: [] };
    const valuation = usdAnnotations && savedFlowUsd(usdAnnotations, [edge]);
    if (valuation) {
      if (valuation.usd !== undefined) group.units = (group.units ?? BigInt(0)) + valuation.usd;
    } else {
      const amount = graphVolumeUnits(edge);
      group.units = group.units === undefined || amount === undefined ? undefined : group.units + amount;
    }
    group.links.push({ edge, peer, observations: saved, valuation });
    groups.set(key, group);
    byAsset.set(asset, groups);
  }
  return [...byAsset].map(([asset, map]) => {
    const groups = [...map.values()].sort((a, b) => {
      if (a.units === b.units) return 0;
      if (a.units === undefined) return 1;
      return b.units === undefined || a.units > b.units ? -1 : 1;
    });
    const allLinks = groups.flatMap(group => group.links);
    const coverage = asset === "USD" ? {
      full: allLinks.filter(link => link.valuation?.estimate?.complete).length,
      partial: allLinks.filter(link => link.valuation?.estimate?.complete === false).length,
      missing: allLinks.filter(link => !link.valuation?.estimate).length,
    } : undefined;
    const withValue = coverage ? groups.filter(group => group.units !== undefined) : groups;
    const total = withValue.length ? withValue.reduce<bigint | undefined>((sum, group) =>
      sum === undefined || group.units === undefined ? undefined : sum + group.units, BigInt(0)) : undefined;
    return { asset, groups, total, coverage };
  });
}

export function peerMonth(time: number) {
  const date = new Date(time);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

export function graphTransfersCount(edges: GraphEdge[]) {
  const bitcoinHashes = new Set<string>();
  // Older snapshots can contain more than one copy of a directed connection.
  const tronCounts = new Map<string, number>();
  let exact = true;
  for (const edge of edges) {
    const measure = graphConnectionCount(edge);
    if (!measure?.exact) exact = false;
    if (!measure) continue;
    if (edge.asset === "BTC") {
      for (const tx of edge.transactions ?? []) {
        const hash = tx.txId.trim().toLowerCase();
        if (hash) bitcoinHashes.add(hash);
      }
    } else {
      const key = JSON.stringify([edge.asset, edge.source, edge.target]);
      const prior = tronCounts.get(key);
      if (prior !== undefined) exact = false;
      tronCounts.set(key, Math.max(prior ?? 0, measure.count));
    }
  }
  const count = [...tronCounts.values()].reduce((n, value) => n + value, bitcoinHashes.size);
  return count ? { count, exact } : undefined;
}

export function graphCounterpartyRows(id: string, edges: GraphEdge[], usdAnnotations?: readonly CaseAnnotation[]) {
  const groups = new Map<string, { row: Peer; transfers: Map<string, PeerTransfer> }>();
  for (const edge of edges) {
    if (edge.kind !== "transfer" || edge.source === edge.target || (edge.source !== id && edge.target !== id)) continue;
    const sent = edge.source === id;
    const peer = sent ? edge.target : edge.source;
    const key = usdAnnotations ? peer : JSON.stringify([peer, edge.asset]);
    let group = groups.get(key);
    if (!group) {
      group = { row: { id: peer, asset: usdAnnotations ? undefined : edge.asset, ...(usdAnnotations && { currency: "USD" }), hashes: 0, monthly: new Map(),
        sent: { edges: [], units: BigInt(0) }, received: { edges: [], units: BigInt(0) } }, transfers: new Map() };
      groups.set(key, group);
    }
    const flow = sent ? group.row.sent : group.row.received;
    flow.edges.push(edge);
    if (!usdAnnotations) {
      const units = graphVolumeUnits(edge);
      flow.units = flow.units !== undefined && units !== undefined ? flow.units + units : undefined;
    }
    for (const tx of edge.transactions ?? []) {
      const hash = tx.txId.toLowerCase();
      const previous = group.transfers.get(hash);
      const time = graphTxTime(tx);
      if (!previous || (previous.time === undefined && time !== undefined)) {
        group.transfers.set(hash, { edge, hash: tx.txId, time });
      }
    }
  }
  return Array.from(groups.values(), ({ row, transfers }) => {
    if (usdAnnotations) {
      for (const flow of [row.sent, row.received]) {
        flow.valuation = savedFlowUsd(usdAnnotations, flow.edges);
        flow.units = flow.edges.length ? flow.valuation.usd : BigInt(0);
      }
    }
    row.count = graphTransfersCount([...row.sent.edges, ...row.received.edges]);
    row.hashes = transfers.size;
    for (const transfer of transfers.values()) {
      const { time } = transfer;
      const month = time === undefined ? null : peerMonth(time);
      const bucket = row.monthly.get(month);
      if (bucket) bucket.push(transfer);
      else row.monthly.set(month, [transfer]);
      if (time === undefined) continue;
      row.first = Math.min(row.first ?? time, time);
      row.last = Math.max(row.last ?? time, time);
    }
    return row;
  });
}

export function sortCounterpartyRows(rows: Peer[], order: PeerOrder, reverse = false) {
  const factor = reverse ? -1 : 1;
  return [...rows].sort((a, b) => {
    if (order === "sent" || order === "received") {
      const asset = (a.asset ?? "").localeCompare(b.asset ?? "");
      if (asset) return asset;
      const left = a[order].units, right = b[order].units;
      if (left !== right) {
        if (left === undefined) return 1;
        if (right === undefined) return -1;
        return left > right ? -factor : factor;
      }
    }
    if (order === "activity" || order === "transfers" || order === "hashes") {
      const value = (row: Peer) => order === "activity" ? row.last : order === "transfers" ? row.count?.count : row.hashes;
      const left = value(a), right = value(b);
      if (left !== right) {
        if (left === undefined) return 1;
        if (right === undefined) return -1;
        return (right - left) * factor;
      }
    }
    return (order === "address" ? factor : 1) * a.id.localeCompare(b.id) || (a.asset ?? "").localeCompare(b.asset ?? "");
  });
}

export type DirectExposure = ReturnType<typeof directCounterpartyGroups>[number];

export function exposureBasisPoints(units: bigint | undefined, total: bigint | undefined) {
  if (units === undefined || total === undefined || total <= BigInt(0)) return undefined;
  return Number((units * BigInt(10000) + total / BigInt(2)) / total);
}

export function exposureBreakdown({ groups, total }: DirectExposure) {
  const hashes = new Set<string>();
  let first: number | undefined;
  let last: number | undefined;
  let labeled = BigInt(0);
  let cumulative = BigInt(0);
  const angle = (units: bigint) => total && total > BigInt(0)
    ? Number(units * BigInt(360000000) / total) / 1000000 : 0;
  // Adjacent arcs share a boundary, including at the split between labeled and unlabeled volume.
  const segments = [...groups].sort((a, b) => Number(!a.categories.length) - Number(!b.categories.length)).map(group => {
    for (const { edge } of group.links) {
      for (const tx of edge.transactions ?? []) {
        hashes.add(tx.txId.toLowerCase());
        const time = graphTxTime(tx);
        if (time === undefined) continue;
        first = Math.min(first ?? time, time);
        last = Math.max(last ?? time, time);
      }
    }
    const start = angle(cumulative);
    cumulative += group.units ?? BigInt(0);
    if (group.categories.length) labeled = cumulative;
    return { key: group.categories.join("+") || "unknown", start, end: angle(cumulative) };
  });
  return { count: graphTransfersCount(groups.flatMap(group => group.links.map(link => link.edge))), hashes: hashes.size, first, last, labeledEnd: angle(labeled), segments };
}
