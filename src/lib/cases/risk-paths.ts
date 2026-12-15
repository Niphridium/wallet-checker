import type { Chain } from "../risk/types";
import type { PathTransfer, SavedCasePath } from "./paths";

type Trace = { addresses: string[]; hashes: string[] };
type DatedLeg = Pick<PathTransfer, "from" | "to" | "txId"> & { time: number };

function tracesFrom(root: string, legs: DatedLeg[], incoming: boolean) {
  const queue = [...legs].sort((a, b) => (incoming ? b.time - a.time : a.time - b.time)
    || a.txId.localeCompare(b.txId) || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  const reached = new Map<string, Trace>([[root, { addresses: [root], hashes: [] }]]);
  for (let start = 0; start < queue.length;) {
    let end = start;
    const additions = new Map<string, Trace>();
    // Each hop must occur strictly later in fund-flow order.
    while (end < queue.length && queue[end].time === queue[start].time) {
      const leg = queue[end++];
      const from = incoming ? leg.to : leg.from;
      const to = incoming ? leg.from : leg.to;
      const prefix = reached.get(from);
      if (!prefix || prefix.addresses.includes(to)) continue;
      const length = prefix.hashes.length + 1;
      if ((reached.get(to)?.hashes.length ?? Infinity) <= length || (additions.get(to)?.hashes.length ?? Infinity) <= length) continue;
      additions.set(to, { addresses: [...prefix.addresses, to], hashes: [...prefix.hashes, leg.txId] });
    }
    for (const [address, trace] of additions) reached.set(address, trace);
    start = end;
  }
  return reached;
}

export function extendedRiskPaths(paths: SavedCasePath[], chain: Chain, root: string, listed: Map<string, number>) {
  const groups = new Map<string, DatedLeg[]>();
  const times = new Map<string, number>();
  const conflicts = new Set<string>();
  for (const path of paths) {
    if (path.chain !== chain) continue;
    const asset = path.criteria?.asset ?? (chain === "bitcoin" ? "BTC" : "USDT");
    if (chain === "bitcoin" ? asset !== "BTC" : asset === "BTC") continue;
    for (const leg of path.hops) {
      if (!leg.timestamp || !Number.isFinite(leg.timestamp) || leg.timestamp < 0 || !leg.txId || !leg.from || !leg.to
        || !Number.isFinite(leg.amount) || leg.amount <= 0) continue;
      const known = times.get(leg.txId);
      if (known !== undefined && known !== leg.timestamp) conflicts.add(leg.txId);
      times.set(leg.txId, leg.timestamp);
      const group = groups.get(asset) ?? [];
      group.push({ from: leg.from, to: leg.to, txId: leg.txId, time: leg.timestamp });
      groups.set(asset, group);
    }
  }
  const matches = [];
  for (const [asset, group] of groups) {
    const legs = group.filter(leg => !conflicts.has(leg.txId));
    for (const incoming of [false, true]) {
      const found = tracesFrom(root, legs, incoming);
      for (const [address, uid] of listed) {
        const trace = found.get(address);
        if (!trace || trace.hashes.length < 3) continue;
        matches.push({ kind: "extended" as const, asset, address, uid,
          path: incoming ? [...trace.addresses].reverse() : trace.addresses,
          txIds: incoming ? [...trace.hashes].reverse() : trace.hashes });
      }
    }
  }
  return matches;
}
