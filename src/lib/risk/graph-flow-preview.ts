import type { GraphEdge, ReportGraph } from "./graph";
import { graphVolumeUnits } from "./graph-transfer-filter";

// Draw one leading sender and recipient for the checked address. Compare amounts
// within one asset only, preferring the USDT history on a TRON snapshot.
export function graphFlowPreview(graph: ReportGraph) {
  const roots = graph.nodes.filter(node => node.type === "address");
  if (roots.length !== 1) return;
  const root = roots[0];
  const incoming = new Map<string, GraphEdge[]>();
  const outgoing = new Map<string, GraphEdge[]>();
  const protectedIds = new Set<string>();
  for (const edge of graph.edges) {
    if (edge.kind !== "transfer" || (edge.source !== root.id && edge.target !== root.id)) {
      protectedIds.add(edge.source);
      protectedIds.add(edge.target);
      continue;
    }
    if (edge.source === edge.target) continue;
    const sent = edge.source === root.id;
    const peer = sent ? edge.target : edge.source;
    const group = sent ? outgoing : incoming;
    if (!group.has(peer)) group.set(peer, []);
    group.get(peer)!.push(edge);
  }
  const peers = new Set([...incoming.keys(), ...outgoing.keys()]);
  if (!peers.size) return;
  function ranked(group: Map<string, GraphEdge[]>) {
    return [...group].map(([id, edges]) => {
      const asset = (["USDT", "BTC", "TRX"] as const).find(asset => edges.some(edge => edge.asset === asset));
      const units = edges.filter(edge => edge.asset === asset).reduce((sum, edge) => sum + (graphVolumeUnits(edge) ?? BigInt(0)), BigInt(0));
      return { id, asset, units };
    }).sort((a, b) => Number(b.asset === "USDT") - Number(a.asset === "USDT")
      || String(a.asset).localeCompare(String(b.asset)) || (a.units > b.units ? -1 : a.units < b.units ? 1 : a.id.localeCompare(b.id)));
  }
  const senders = ranked(incoming), recipients = ranked(outgoing);
  const leading = new Set(protectedIds);
  if (senders[0]) leading.add(senders[0].id);
  if (recipients[0]) leading.add(recipients[0].id);
  if (peers.size <= 4) for (const id of peers) leading.add(id);
  const left = new Set(incoming.keys());
  if (recipients[0] && recipients[0].id !== senders[0]?.id) left.delete(recipients[0].id);
  return { root, peers, incoming, outgoing, left, hidden: new Set([...peers].filter(id => !leading.has(id))) };
}
