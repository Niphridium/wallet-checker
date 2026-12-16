import "server-only";
import type { CollectionCheckpoint, HistoryScope } from "@/lib/cases/deep-check-jobs";
import { BITCOIN_PAGE_SIZE, getBitcoinAccount, getBitcoinTransactions } from "@/lib/bitcoin/client";
import { serviceLookup, serviceMeta } from "@/lib/sources/services";
import { screenWallet } from "@/lib/sources/opensanctions";
import { currentOfac } from "@/lib/ofac/runtime";
import { bitcoinFacts } from "./bitcoin-facts";
import { counterpartyTransactions } from "./evidence";
import { levelFromScore, scoreFromFlags } from "./scoring";
import { screeningFailure, sourceErrorReason } from "./source-errors";
import type { RiskEvidence, RiskFlag, RiskReport, SourceStatus } from "./types";
const settle = async <T>(p: Promise<T>) => { try { return { ok: true as const, value: await p }; } catch (error) { return { ok: false as const, error, reason: sourceErrorReason(error) }; } };
export async function buildBitcoinReport(address: string, historyPages: 2 | 4 = 2, onAnalyze?: () => void, monitoring = false, checkpoint?: CollectionCheckpoint, scope?: HistoryScope): Promise<RiskReport> {
  const ofacList = await currentOfac("bitcoin");
  const findOfac = ofacList.lookup;
  const flags: RiskFlag[] = [];
  const sources: SourceStatus[] = [];
  const labels = monitoring ? [] : serviceLookup(address, "bitcoin");
  const meta = serviceMeta("bitcoin");
  const serviceEvidence = (wallet: string, labels: string[]): RiskEvidence => ({ kind: "service", address: wallet, labels, importedAt: meta.importedAt });
  const ofacEvidence = (wallet: string, uid: number): RiskEvidence => ({ kind: "ofac", address: wallet, uid, publishDate: ofacList.publishDate });
  if (labels.length) flags.push({ code: "SERVICE_MATCH", source: "services", severity: "info", params: { name: labels.join("; ") }, evidence: [serviceEvidence(address, labels)] });
  if (!monitoring && meta.count) sources.push({ id: "services", status: "checked", note: { kind: "services", ...meta } });
  const ofac = findOfac(address);
  if (ofac) flags.push({ code: "OFAC_SDN_MATCH", source: "ofac_sdn", severity: "high", params: { name: ofac.name, programs: ofac.programs, uid: ofac.uid }, evidence: [ofacEvidence(address, ofac.uid)] });
  sources.push({ id: "ofac_sdn", status: ofacList.available ? "checked" : "error", note: { kind: "ofac", publishDate: ofacList.publishDate, count: ofacList.count } });
  const screening = monitoring ? null : screenWallet(address);
  let reachedPageBudget = false;
  const [account, transactions, screened] = await Promise.all([settle(getBitcoinAccount(address)), settle(getBitcoinTransactions(address, historyPages, checkpoint && ((step, rows, cursor) =>
    checkpoint(step, rows.map(tx => {
      const received = tx.vout.reduce((sum, out) => sum + (out.scriptpubkey_address === address ? BigInt(out.value) : BigInt(0)), BigInt(0));
      const spent = tx.vin.reduce((sum, input) => sum + (input.prevout?.scriptpubkey_address === address ? BigInt(input.prevout.value) : BigInt(0)), BigInt(0));
      return { txId: tx.txid, timestamp: tx.status.block_time! * 1000, amountUnits: String(received >= spent ? received - spent : spent - received),
        direction: received === spent ? "self" : received > spent ? "incoming" : "outgoing" };
    }), cursor)), scope?.cursor?.chain === "bitcoin" ? scope.cursor : undefined, scope?.cutoff, scope?.from, () => { reachedPageBudget = true; })), screening ? settle(screening) : null]);
  if (scope && !transactions.ok && /\b429\b/.test(transactions.error instanceof Error ? transactions.error.message : "")) throw new Error("history_rate_limit");
  if ((scope?.resumed || scope?.cursor || scope?.from !== undefined) && !transactions.ok) throw new Error(transactions.error instanceof Error && ["history_changed", "history_window_limit"].includes(transactions.error.message) ? transactions.error.message : "history_unavailable");
  onAnalyze?.();
  let entity: RiskReport["entity"], watchlist: RiskReport["watchlist"];
  if (screened) {
    if (screened.ok) {
      const match = screened.value;
      if (match.matched) {
        entity = match.entity; watchlist = { topics: match.topics, datasets: match.datasets };
        if (!ofac) flags.push({ code: "WATCHLIST_MATCH", source: "opensanctions", severity: match.topics.some(t => t.startsWith("sanction")) ? "high" : "medium", params: { name: entity?.name, sanctioned: match.topics.some(t => t.startsWith("sanction")), count: entity?.sanctions.length ?? 0 }, evidence: [{ kind: "watchlist", address, walletId: match.walletId, datasets: match.datasets }] });
      }
      sources.push({ id: "opensanctions", status: "checked", note: { kind: "opensanctions", matched: match.matched } });
    } else sources.push(screeningFailure(screened.reason));
  }
  const txs = transactions.ok ? transactions.value : [];
  const facts = bitcoinFacts(address, txs);
  const ofacPartyEvidence: RiskEvidence[] = [];
  for (const party of facts.counterparties) {
    party.serviceLabels = monitoring ? [] : serviceLookup(party.address, "bitcoin");
    if (party.serviceLabels.length) party.flags.push("SERVICE_LIST");
    const match = findOfac(party.address);
    if (match) {
      party.flags.push("OFAC_SDN");
      party.ofacName = match.name;
      ofacPartyEvidence.push(ofacEvidence(party.address, match.uid));
    }
  }
  const sanctionParties = facts.counterparties.filter(p => p.flags.includes("OFAC_SDN"));
  if (sanctionParties.length) flags.push({
    code: "OFAC_COUNTERPARTY", source: "ofac_sdn", severity: "high",
    params: { count: sanctionParties.length, amount: sanctionParties.reduce((n, p) => n + (p.btcIn ?? 0) + (p.btcOut ?? 0), 0), name: sanctionParties[0].ofacName },
    evidence: [counterpartyTransactions(sanctionParties.map(p => p.address), facts.transactionIndexes), ...ofacPartyEvidence],
  });
  const serviceParties = facts.counterparties.filter(p => p.serviceLabels?.length && (p.btcIn ?? 0) + (p.btcOut ?? 0) >= 0.00001);
  if (serviceParties.length) flags.push({
    code: "SERVICE_COUNTERPARTY", source: "services", severity: "info",
    params: { count: serviceParties.length, name: [...new Set(serviceParties.flatMap(p => p.serviceLabels ?? []))].join("; "), amount: serviceParties.reduce((n, p) => n + (p.btcIn ?? 0) + (p.btcOut ?? 0), 0) },
    evidence: [counterpartyTransactions(serviceParties.map(p => p.address), facts.transactionIndexes), ...serviceParties.map(p => serviceEvidence(p.address, p.serviceLabels ?? []))],
  });
  const times = txs.flatMap(tx => tx.status.block_time ? [tx.status.block_time * 1000] : []);
  const truncated = scope?.from !== undefined ? reachedPageBudget : account.ok ? account.value.chain_stats.tx_count > txs.length : txs.length >= historyPages * BITCOIN_PAGE_SIZE;
  const onchainFailure = !account.ok ? account : !transactions.ok ? transactions : undefined;
  sources.push({ id: "onchain", status: onchainFailure ? "error" : "checked", note: onchainFailure ? { kind: "error", reason: onchainFailure.reason } : txs.length ? { kind: "transfers", count: txs.length, truncated, from: Math.min(...times), to: Math.max(...times) } : { kind: "no_transfers" } });
  const complete = sources.every(s => s.status !== "error") && (scope?.from === undefined || !truncated);
  const score = scoreFromFlags(flags), level = levelFromScore(score);
  const verdict = ofac ? "sanctioned" : flags.some(f => f.code === "WATCHLIST_MATCH" && f.params.sanctioned) ? "sanctioned_intl" : level === "high" ? "high" : level === "medium" ? "medium" : !complete ? "insufficient" : labels.length ? "service" : account.ok && account.value.chain_stats.tx_count === 0 && account.value.mempool_stats.tx_count === 0 ? "unused" : "clean";
  return { id: address, chain: "bitcoin", address, score, level, verdict, flags, entity, watchlist, complete, generatedAt: new Date().toISOString(), methodologyVersion: "btc-v2",
    ...(monitoring && { coverage: "monitoring_ofac_onchain" as const }), evidence: facts.evidence, counterparties: facts.counterparties.slice(0, 12), sources, facts: {
    activated: account.ok ? account.value.chain_stats.tx_count + account.value.mempool_stats.tx_count > 0 : txs.length ? true : undefined,
    firstSeen: scope?.from === undefined && !truncated && times.length ? Math.min(...times) : undefined, lastSeen: times.length ? Math.max(...times) : undefined,
    btcBalance: account.ok ? (account.value.chain_stats.funded_txo_sum - account.value.chain_stats.spent_txo_sum) / 1e8 : undefined,
    btcIn: transactions.ok ? facts.received : undefined, btcOut: transactions.ok ? facts.sent : undefined,
    confirmedTransactions: account.ok ? account.value.chain_stats.tx_count : undefined,
    transfersAnalyzed: txs.length, historyStatus: transactions.ok ? "checked" : "error", windowFrom: times.length ? Math.min(...times) : undefined, windowTo: times.length ? Math.max(...times) : undefined, windowTruncated: truncated, usdtIn: 0, usdtOut: 0,
  } };
}
