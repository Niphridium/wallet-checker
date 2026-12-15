import { csvField } from "../lists/csv-export";
import type { GraphCategoryObservation } from "./graph";
import { exposureBasisPoints, graphTransfersCount, type DirectExposure, type Peer } from "./graph-counterparties";
import { graphDecimalAmount } from "./graph-transfer-filter";

type PeerDetails = { address: string; label?: string; observations: GraphCategoryObservation[]; visible: boolean };

export function counterpartyCsv(focus: string, rows: readonly Peer[], describe: (row: Peer) => PeerDetails) {
  const header = ["focus_address", "counterparty", "label", "asset", "sent", "received", "saved_hashes",
    "first_transfer_utc", "last_transfer_utc", "category_observations", "on_canvas", "transfer_count", "count_coverage"];
  const usd = rows.some(row => row.currency === "USD");
  if (usd) header.push("sent_coverage", "received_coverage", "sent_links_with_rate", "received_links_with_rate");
  const records = rows.map(row => {
    const peer = describe(row);
    const amount = (units?: bigint) => units !== undefined && row.asset ? graphDecimalAmount(units.toString(), row.asset) : undefined;
    const observed = peer.observations.map(item => [item.category, item.observedAt].filter(Boolean).join(" ")).join(" | ");
    const coverage = (flow: Peer["sent"]) => !flow.edges.length ? "no_transfers" : !flow.valuation?.estimate ? "no_rate" : flow.valuation.estimate.complete ? "complete" : "partial";
    const usdAmount = (flow: Peer["sent"]) => {
      const units = flow.valuation?.usd;
      if (units === undefined) return;
      return graphDecimalAmount(units.toString(), "USD");
    };
    return [focus.replace(/^a:/, ""), peer.address, peer.label, row.currency ?? row.asset, usd ? usdAmount(row.sent) : amount(row.sent.units), usd ? usdAmount(row.received) : amount(row.received.units),
      row.hashes, row.first === undefined ? undefined : new Date(row.first).toISOString(),
      row.last === undefined ? undefined : new Date(row.last).toISOString(), observed, String(peer.visible), row.count?.count, row.count ? (row.count.exact ? "in_snapshot" : "at_least") : "unknown",
      ...(usd ? [coverage(row.sent), coverage(row.received), row.sent.valuation?.valued, row.received.valuation?.valued] : [])];
  });
  return "\uFEFF" + [header, ...records].map(record => record.map(csvField).join(",")).join("\r\n") + "\r\n";
}

export function exposureCsv(focus: string, direction: "in" | "out", exposure: DirectExposure, groups: DirectExposure["groups"]) {
  const header = ["focus_address","direction","currency","categories","category_amount","denominator","share_percent",
    "links","transfer_count","count_coverage","fully_valued_links","partially_valued_links","links_without_rate"];
  const { asset, total } = exposure;
  const amount = (units?: bigint) => asset && units !== undefined ? graphDecimalAmount(units.toString(), asset) : undefined;
  const rows = groups.map(group => {
    const points = exposureBasisPoints(group.units, total);
    const share = points === undefined ? undefined : points === 0 && group.units ? "<0.01" : (points / 100).toFixed(2);
    const count = graphTransfersCount(group.links.map(link => link.edge));
    const full = group.links.filter(link => link.valuation?.estimate?.complete).length;
    const partial = group.links.filter(link => link.valuation?.estimate?.complete === false).length;
    return [focus, direction, asset, group.categories.join("+") || "unknown", amount(group.units), amount(total), share,
      group.links.length, count?.count, !count ? "unknown" : count.exact ? "in_snapshot" : "at_least",
      ...(asset === "USD" ? [full, partial, group.links.length - full - partial] : [null, null, null])];
  });
  return "\uFEFF" + [header, ...rows].map(row => row.map(csvField).join(",")).join("\r\n") + "\r\n";
}
