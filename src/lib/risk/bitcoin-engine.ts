import "server-only";
import { getBitcoinAccount, getBitcoinTransactions } from "@/lib/bitcoin/client";
import { serviceLookup, serviceMeta } from "@/lib/sources/services";
import { screenWallet } from "@/lib/sources/opensanctions";
import { currentOfac } from "@/lib/ofac/runtime";
import { bitcoinFacts } from "./bitcoin-facts";
import { levelFromScore, scoreFromFlags } from "./scoring";
import type { RiskFlag, RiskReport, SourceStatus } from "./types";
const settle = async <T>(p: Promise<T>) => { try { return { ok: true as const, value: await p }; } catch { return { ok: false as const }; } };
export async function buildBitcoinReport(address: string): Promise<RiskReport> {
  const BITCOIN_OFAC_META = await currentOfac("bitcoin");
  const bitcoinOfacLookup = BITCOIN_OFAC_META.lookup;
  const flags: RiskFlag[] = [];
  const sources: SourceStatus[] = [];
  const labels = serviceLookup(address, "bitcoin");
  const meta = serviceMeta("bitcoin");
  if (labels.length) flags.push({ code: "SERVICE_MATCH", source: "services", severity: "high", params: { name: labels.join("; ") } });
  sources.push({ id: "services", status: "checked", note: { kind: "services", ...meta } });
  const ofac = bitcoinOfacLookup(address);
  if (ofac) flags.push({ code: "OFAC_SDN_MATCH", source: "ofac_sdn", severity: "high", params: { name: ofac.name, programs: ofac.programs, uid: ofac.uid } });
  sources.push({ id: "ofac_sdn", status: BITCOIN_OFAC_META.available ? "checked" : "error", note: BITCOIN_OFAC_META.available ? { kind: "ofac", publishDate: BITCOIN_OFAC_META.publishDate, count: BITCOIN_OFAC_META.count } : { kind: "error" } });
  const screening = screenWallet(address);
  const [account, transactions, screened] = await Promise.all([settle(getBitcoinAccount(address)), settle(getBitcoinTransactions(address)), screening ? settle(screening) : null]);
  let entity: RiskReport["entity"], watchlist: RiskReport["watchlist"];
  if (screened) {
    if (screened.ok) {
      const match = screened.value;
      if (match.matched) {
        entity = match.entity; watchlist = { topics: match.topics, datasets: match.datasets };
        if (!ofac) flags.push({ code: "WATCHLIST_MATCH", source: "opensanctions", severity: match.topics.some(t => t.startsWith("sanction")) ? "high" : "medium", params: { name: entity?.name, sanctioned: match.topics.some(t => t.startsWith("sanction")), count: entity?.sanctions.length ?? 0 } });
      }
      sources.push({ id: "opensanctions", status: "checked", note: { kind: "opensanctions", matched: match.matched } });
    } else sources.push({ id: "opensanctions", status: "error", note: { kind: "error" } });
  }
  const txs = transactions.ok ? transactions.value : [];
  const facts = bitcoinFacts(address, txs);
  for (const party of facts.counterparties) {
    party.serviceLabels = serviceLookup(party.address, "bitcoin");
    if (party.serviceLabels.length) party.flags.push("SERVICE_LIST");
    const match = bitcoinOfacLookup(party.address);
    if (match) { party.flags.push("OFAC_SDN"); party.ofacName = match.name; }
  }
  const sanctionParties = facts.counterparties.filter(p => p.flags.includes("OFAC_SDN"));
  if (sanctionParties.length) flags.push({ code: "OFAC_COUNTERPARTY", source: "ofac_sdn", severity: "high", params: { count: sanctionParties.length, amount: sanctionParties.reduce((n, p) => n + (p.btcIn ?? 0) + (p.btcOut ?? 0), 0), name: sanctionParties[0].ofacName } });
  const serviceParties = facts.counterparties.filter(p => p.serviceLabels?.length && (p.btcIn ?? 0) + (p.btcOut ?? 0) >= 0.00001);
  if (serviceParties.length) flags.push({ code: "SERVICE_COUNTERPARTY", source: "services", severity: "medium", params: { count: serviceParties.length, name: [...new Set(serviceParties.flatMap(p => p.serviceLabels ?? []))].join("; "), amount: serviceParties.reduce((n, p) => n + (p.btcIn ?? 0) + (p.btcOut ?? 0), 0) } });
  const times = txs.flatMap(tx => tx.status.block_time ? [tx.status.block_time * 1000] : []);
  const truncated = account.ok ? account.value.chain_stats.tx_count > txs.length : txs.length >= 50;
  const onchainOk = account.ok && transactions.ok;
  sources.push({ id: "onchain", status: onchainOk ? "checked" : "error", note: onchainOk ? txs.length ? { kind: "transfers", count: txs.length, truncated, from: Math.min(...times), to: Math.max(...times) } : { kind: "no_transfers" } : { kind: "error" } });
  const complete = sources.every(s => s.status === "checked");
  const score = scoreFromFlags(flags), level = levelFromScore(score);
  const verdict = ofac ? "sanctioned" : flags.some(f => f.code === "WATCHLIST_MATCH" && f.params.sanctioned) ? "sanctioned_intl" : labels.length ? "service" : level === "high" ? "high" : level === "medium" ? "medium" : !complete ? "insufficient" : account.ok && account.value.chain_stats.tx_count === 0 && account.value.mempool_stats.tx_count === 0 ? "unused" : "clean";
  return { id: address, chain: "bitcoin", address, score, level, verdict, flags, entity, watchlist, complete, generatedAt: new Date().toISOString(), methodologyVersion: "btc-v1", evidence: facts.evidence, counterparties: facts.counterparties.slice(0, 12), sources, facts: {
    activated: account.ok ? account.value.chain_stats.tx_count + account.value.mempool_stats.tx_count > 0 : txs.length ? true : undefined,
    firstSeen: !truncated && times.length ? Math.min(...times) : undefined, lastSeen: times.length ? Math.max(...times) : undefined,
    btcBalance: account.ok ? (account.value.chain_stats.funded_txo_sum - account.value.chain_stats.spent_txo_sum) / 1e8 : undefined,
    btcIn: transactions.ok ? facts.received : undefined, btcOut: transactions.ok ? facts.sent : undefined,
    confirmedTransactions: account.ok ? account.value.chain_stats.tx_count : undefined,
    transfersAnalyzed: txs.length, windowFrom: times.length ? Math.min(...times) : undefined, windowTo: times.length ? Math.max(...times) : undefined, windowTruncated: truncated, usdtIn: 0, usdtOut: 0,
  } };
}
