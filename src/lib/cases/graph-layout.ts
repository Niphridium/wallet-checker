import { placeBitcoinTransfers, type GraphNode, type ReportGraph } from "@/lib/risk/graph";
import { buildCaseGraph, CASE_COORDINATE_LIMIT, CASE_LIMITS, type CaseDocument, type CasePosition } from "./model";
import type { GraphLibraryFocus } from "./graph-library";

export function caseBranchAction(document: Pick<CaseDocument, "addresses" | "snapshots" | "deepChecks">, address: string) {
  const saved = document.snapshots.some(item => item.address === address)
    || document.deepChecks?.some(report => report.address === address
      && (report.facts?.historyStatus !== "error" || report.facts?.indexedHistory || (report.chain === "tron" && !!report.nativeTrxHistory?.transfers.length)));
  if (!saved) return "load";
  return document.addresses.some(item => item.address === address) ? undefined : "show";
}

export function caseAddressConnections(document: Pick<CaseDocument, "addresses" | "snapshots" | "deepChecks">, graph: ReportGraph) {
  const { addresses } = document;
  const networks = new Map(addresses.map(wallet => ["a:" + wallet.address, wallet.chain]));
  const paired = addresses.filter(wallet => addresses.some(other => other.chain === wallet.chain && other.address !== wallet.address));
  const missing = paired.filter(wallet => caseBranchAction(document, wallet.address) === "load");
  const occupied = document.snapshots.filter(item => networks.has("a:" + item.address)).length;
  const connections = graph.edges.filter(edge => {
    const chain = networks.get(edge.source);
    return edge.kind === "transfer" && edge.source !== edge.target && chain !== undefined && networks.get(edge.target) === chain;
  });
  return { connections, missing, paired: paired.length, capacity: Math.max(0, CASE_LIMITS.snapshots - occupied) };
}

export type SnapshotPeer = { root: string; peer: string };

export function savedBitcoinPeers(document: Pick<CaseDocument, "addresses" | "snapshots">, root: string) {
  const placed = new Set(document.addresses.filter(item => item.chain === "bitcoin").map(item => item.address));
  if (!placed.has(root)) return [];
  const peers = new Set<string>();
  for (const snapshot of document.snapshots) {
    if (snapshot.chain !== "bitcoin" || snapshot.address !== root) continue;
    for (const row of snapshot.graph.additionalBitcoinTransfers ?? []) {
      if (row.transactions.length && !placed.has(row.peer)) peers.add(row.peer);
    }
  }
  return [...peers].sort();
}

export function buildCaseCanvas(document: Pick<CaseDocument, "addresses" | "snapshots" | "positions" | "deepChecks" | "paths">, focus?: GraphLibraryFocus | "allSavedTransfers", selected?: SnapshotPeer) {
  const included = new Set(document.addresses.map(entry => entry.address));
  const focusAddress = focus !== "allSavedTransfers" && focus?.kind === "address" ? focus.value : undefined;
  const focusHash = focus !== "allSavedTransfers" && focus?.kind === "transaction" ? focus.value : undefined;
  const snapshots = document.snapshots.filter(s => included.has(s.address)).map(s => {
    if (s.chain !== "bitcoin" || !s.graph.additionalBitcoinTransfers?.length) return s;
    const peers = new Set([s.address]);
    if (focus === "allSavedTransfers") for (const row of s.graph.additionalBitcoinTransfers) peers.add(row.peer);
    if (focusAddress) peers.add(focusAddress);
    if (selected && s.address === selected.root) peers.add(selected.peer);
    if (peers.size === 1) return s;
    const graph = placeBitcoinTransfers(s.graph, peers, s.checkedAt);
    return graph === s.graph ? s : { ...s, graph };
  });
  const graph = buildCaseGraph({ ...document, snapshots }, focusHash);
  return layoutCaseGraph(graph, document.positions);
}

/** Place incoming and outgoing branches on opposite sides of the case addresses. */
export function layoutCaseGraph(graph: ReportGraph, positions: Record<string, CasePosition>): ReportGraph {
  const adjacent = new Map<string, { id: string; step: number }[]>();
  function connect(from: string, id: string, step: number) {
    const neighbors = adjacent.get(from) ?? [];
    neighbors.push({ id, step });
    adjacent.set(from, neighbors);
  }

  for (const { source, target, kind } of [...graph.edges].sort((a, b) => Number(b.kind === "transfer") - Number(a.kind === "transfer"))) {
    connect(source, target, kind === "transfer" ? 1 : 0);
    connect(target, source, kind === "transfer" ? -1 : 0);
  }

  const columns = new Map<string, number>();
  const queue = graph.nodes.filter(node => node.type === "address").map(node => node.id);
  for (const id of queue) columns.set(id, 0);
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index];
    const column = columns.get(id)!;
    for (const neighbor of adjacent.get(id) ?? []) {
      if (columns.has(neighbor.id)) continue;
      const next = column + (neighbor.step === 0 ? 0 : Math.sign(column) || neighbor.step);
      columns.set(neighbor.id, next);
      queue.push(neighbor.id);
    }
  }

  const grouped = new Map<number, GraphNode[]>();
  for (const node of graph.nodes) {
    const column = columns.get(node.id) ?? 0;
    const row = grouped.get(column) ?? [];
    row.push(node);
    grouped.set(column, row);
  }

  const rowsPerColumn = 6;
  const slots = (row: GraphNode[]) => Math.ceil(row.length / rowsPerColumn);
  const leftSlots = [...grouped].reduce((sum, [column, row]) => sum + (column < 0 ? slots(row) : 0), 0);
  let slot = -leftSlots;
  const nodes = [...grouped].sort(([a], [b]) => a - b).flatMap(([column, row]) => {
    const start = slot;
    const width = slots(row);
    slot += width;
    return row.map((node, index) => {
      const block = Math.floor(index / rowsPerColumn);
      const x = start + (column < 0 ? width - 1 - block : block);
      const count = Math.min(rowsPerColumn, row.length - block * rowsPerColumn);
      const y = index % rowsPerColumn - (count - 1) / 2;
      return { ...node, ...(positions[node.id] ?? { x: 500 + x * 210, y: 310 + y * 103 }) };
    });
  });
  return { ...graph, nodes };
}

/** Move only direct transfer peers in the current view. Existing positions outside it belong to the draft, too. */
export function arrangeCounterparties(visible: ReportGraph, centerId: string, draft: Pick<CaseDocument, "nodeViews" | "positions" | "annotations">) {
  const center = visible.nodes.find(node => node.id === centerId);
  if (!center) return { status: "unchanged" } as const;
  const peerIds = new Set<string>();
  for (const edge of visible.edges) {
    if (edge.kind !== "transfer") continue;
    if (edge.target === centerId) peerIds.add(edge.source);
    if (edge.source === centerId) peerIds.add(edge.target);
  }
  peerIds.delete(centerId);
  const moving = visible.nodes.filter(node => peerIds.has(node.id) && !draft.nodeViews?.[node.id]?.pinned)
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  if (!moving.length) return { status: "unchanged" } as const;
  const movingIds = new Set(moving.map(node => node.id));
  const fixed = visible.nodes.filter(node => !movingIds.has(node.id));
  const positions: Record<string, CasePosition> = {};
  let placed = 0;
  // Equal angular slots on each ring keep even large sets readable. Discard blocked slots before distributing peers.
  for (let radius = 210; placed < moving.length && radius <= 3 * CASE_COORDINATE_LIMIT; radius += 210) {
    const slots = Math.floor(2 * Math.PI * radius / 205);
    const free: CasePosition[] = [];
    for (let slot = 0; slot < slots; slot++) {
      const angle = 2 * Math.PI * slot / slots;
      const x = Math.round(center.x + radius * Math.cos(angle));
      const y = Math.round(center.y + radius * Math.sin(angle));
      if (Math.abs(x) > CASE_COORDINATE_LIMIT || Math.abs(y) > CASE_COORDINATE_LIMIT) continue;
      if (fixed.some(node => Math.abs(x - node.x) < 170 && Math.abs(y - node.y) < 95)) continue;
      if (draft.annotations?.some(note => Math.abs(x - note.x) < 200 && Math.abs(y - note.y) < 110)) continue;
      free.push({ x, y });
    }
    const count = Math.min(free.length, moving.length - placed);
    for (let i = 0; i < count; i++) {
      const node = moving[placed++];
      const point = free[Math.floor(i * free.length / count)];
      if (node.x !== point.x || node.y !== point.y) positions[node.id] = point;
    }
  }
  if (placed < moving.length) return { status: "space" } as const;
  const changed = Object.keys(positions);
  if (!changed.length) return { status: "unchanged" } as const;
  if (Object.keys(draft.positions).length + changed.filter(id => !Object.hasOwn(draft.positions, id)).length > CASE_LIMITS.positions) {
    return { status: "limit" } as const;
  }
  return { status: "arranged", positions } as const;
}
