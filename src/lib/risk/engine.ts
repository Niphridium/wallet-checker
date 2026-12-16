import "server-only";
import type { CollectionCheckpoint, HistoryScope } from "@/lib/cases/deep-check-jobs";
import { SERVICE_META, serviceLookup } from "@/lib/sources/services";
import { currentOfac } from "@/lib/ofac/runtime";
import { screenWallet, type WalletScreening } from "@/lib/sources/opensanctions";
import {
  getAccount,
  getNativeTrxHistory,
  getUsdtBalance,
  getUsdtTransfers,
  isUsdtBlacklisted,
  USDT_CONTRACT,
  type TronAccount,
  type UsdtTransfer,
} from "@/lib/tron/client";
import {
  ageFlag,
  aggregateCounterparties,
  passThroughFlag,
  poisoningFlag,
  serviceVolumeFlag,
} from "@/lib/risk/heuristics";
import type { AddressFacts, RiskEvidence, RiskFlag, RiskLevel, RiskReport, SourceErrorReason, SourceStatus, VerdictCode } from "@/lib/risk/types";
import { counterpartyTransactions } from "./evidence";
import { isTransient, screeningFailure, sourceErrorReason, transientFailure } from "./source-errors";
import { levelFromScore, scoreFromFlags, WEIGHT } from "./scoring";
import { sumUsdt } from "./usdt";
import { readTronTransferIndex } from "@/lib/tron/transfer-index";
import { buildBitcoinReport } from "./bitcoin-engine";

export { levelFromScore, scoreFromFlags };

const MAX_TRANSFERS = 400;
const COUNTERPARTIES_TO_CHECK = process.env.TRONGRID_API_KEY ? 10 : 6;
const COUNTERPARTIES_TO_SHOW = 12;

async function settle<T>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string; reason: SourceErrorReason }> {
  try {
    return { ok: true, value: await p };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), reason: sourceErrorReason(e) };
  }
}

/* --- короткий кэш, чтобы обновление страницы не гоняло API заново --- */
const CACHE_TTL = 5 * 60_000;
const cache = new Map<string, { at: number; report: Promise<RiskReport> }>();

export function buildReport(address: string, opts: { fresh?: boolean; monitoring?: boolean } = {}): Promise<RiskReport> {
  const key = opts.monitoring ? `monitoring:${address}` : address;
  const hit = cache.get(key);
  // «Проверить заново» обходит кэш, но не чаще раза в 20 секунд на адрес
  const ttl = opts.fresh ? 20_000 : CACHE_TTL;
  if (hit && Date.now() - hit.at < ttl) return hit.report;
  const report = /^(bc1|[13])/i.test(address) ? buildBitcoinReport(address, undefined, undefined, opts.monitoring)
    : buildReportUncached(address, undefined, undefined, opts.monitoring);
  cache.set(key, { at: Date.now(), report });
  const forget = () => { if (cache.get(key)?.report === report) cache.delete(key); };
  report.then(result => {
    // Monitoring may share in-flight requests only. Each completed run advances last_checked_at.
    // A failure that a retry can fix (timeout, rate limit, provider error) is not kept either.
    if (opts.monitoring || result.tronTransferConflicts?.length || result.facts.historyStatus === "error" || result.facts.indexedHistory || (result.nativeTrxHistory && result.nativeTrxHistory.status !== "checked") || transientFailure(result.sources)) forget();
  }, forget);
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return report;
}

export function buildDeepReport(address: string, chain: RiskReport["chain"], onAnalyze: () => void, checkpoint?: CollectionCheckpoint, scope?: HistoryScope): Promise<RiskReport> {
  return chain === "bitcoin"
    ? buildBitcoinReport(address, 4, onAnalyze, false, checkpoint, scope)
    : buildReportUncached(address, 800, onAnalyze, false, checkpoint, scope);
}

async function buildReportUncached(address: string, maxTransfers = MAX_TRANSFERS, onAnalyze?: () => void, monitoring = false, checkpoint?: CollectionCheckpoint, scope?: HistoryScope): Promise<RiskReport> {
  const sourceOfac = await currentOfac("tron");
  const ofacLookup = sourceOfac.lookup;
  const flags: RiskFlag[] = [];
  const sources: SourceStatus[] = [];
  const serviceEvidence = (wallet: string, labels: string[]): RiskEvidence => ({ kind: "service", address: wallet, labels, importedAt: SERVICE_META.importedAt });
  const ofacEvidence = (wallet: string, uid: number): RiskEvidence => ({ kind: "ofac", address: wallet, uid, publishDate: sourceOfac.publishDate });
  const blacklistEvidence = (wallet: string): RiskEvidence => ({ kind: "tether", address: wallet, contract: USDT_CONTRACT, checkedAt: new Date().toISOString() });

  const serviceLabels = monitoring ? [] : serviceLookup(address);
  if (serviceLabels.length) flags.push({ code: "SERVICE_MATCH", source: "services", severity: "info", params: { name: serviceLabels.join("; ") }, evidence: [serviceEvidence(address, serviceLabels)] });
  if (!monitoring && SERVICE_META.count) sources.push({ id: "services", status: "checked", note: { kind: "services", count: SERVICE_META.count, importedAt: SERVICE_META.importedAt } });

  /* 1. OFAC — локальная база, мгновенно */
  const ofac = ofacLookup(address);
  if (ofac) {
    flags.push({
      code: "OFAC_SDN_MATCH",
      source: "ofac_sdn",
      severity: "high",
      params: { name: ofac.name, programs: ofac.programs, uid: ofac.uid },
      evidence: [ofacEvidence(address, ofac.uid)],
    });
  }
  sources.push({
    id: "ofac_sdn",
    status: sourceOfac.available ? "checked" : "error",
    note: { kind: "ofac", publishDate: sourceOfac.publishDate, count: sourceOfac.count },
  });

  /* 2. Санкционные списки разных стран (OpenSanctions) — параллельно с блокчейном */
  const screening = monitoring ? null : screenWallet(address);
  const screeningP = screening ? settle(screening) : Promise.resolve(null);

  /* 3. On-chain: блэклист, балансы, история */
  // Reserve the first TronGrid request for the history used to draw the graph.
  const transfers = await settle(getUsdtTransfers(address, maxTransfers, undefined, checkpoint && ((step, rows, cursor) =>
      checkpoint(step, rows.map(t => ({
        txId: t.txId, timestamp: t.timestamp, amountUnits: t.amountUnits!, eventIndex: t.eventIndex,
        from: t.from, to: t.to, direction: t.to === address && t.from === address ? "self" : t.to === address ? "incoming" : "outgoing",
      })), cursor)), scope));
  const nativeTrxHistory = !monitoring && !onAnalyze ? await getNativeTrxHistory(address) : undefined;
  const [screened, frozen, account, balance] = await Promise.all([
    screeningP,
    settle(isUsdtBlacklisted(address).then(value => value ? blacklistEvidence(address) : null)),
    settle(getAccount(address)),
    settle(getUsdtBalance(address)),
  ]);
  if (scope && !transfers.ok && /\b429\b/.test(transfers.error)) throw new Error("history_rate_limit");
  if ((scope?.resumed || scope?.cursor || scope?.from !== undefined) && !transfers.ok) throw new Error(transfers.error === "history_changed" ? "history_changed" : "history_unavailable");
  if (!transfers.ok) {
    const status = /^TronGrid (\d{3}) /.exec(transfers.error)?.[1];
    console.warn("TRON transfer history unavailable", status ?? "response_or_network_error");
  }
  onAnalyze?.();

  let entity: RiskReport["entity"];
  let watchlist: RiskReport["watchlist"];
  if (screened) {
    if (screened.ok) {
      const w: WalletScreening = screened.value;
      if (w.matched) {
        entity = w.entity;
        watchlist = { topics: w.topics, datasets: w.datasets };
        const sanctioned = w.topics.some((t) => t.startsWith("sanction"));
        // если OFAC уже дал находку — не дублируем её, только добавляем в отчёт владельца и связи
        if (!ofac) {
          flags.push({
            code: "WATCHLIST_MATCH",
            source: "opensanctions",
            severity: sanctioned ? "high" : "medium",
            params: { name: w.entity?.name, count: w.entity?.sanctions.length ?? 0, sanctioned },
          evidence: [{ kind: "watchlist", address, walletId: w.walletId, datasets: w.datasets }],
          });
        }
      }
      sources.push({ id: "opensanctions", status: "checked", note: { kind: "opensanctions", matched: w.matched } });
    } else {
      sources.push(screeningFailure(screened.reason));
    }
  }

  if (frozen.ok) {
    if (frozen.value) {
      flags.push({
        code: "USDT_FROZEN",
        source: "tether_blacklist",
        severity: "high",
        params: balance.ok ? { amount: balance.value } : {},
        evidence: [frozen.value],
      });
    }
    sources.push({ id: "tether_blacklist", status: "checked", note: { kind: "checked_now" } });
  } else {
    sources.push({ id: "tether_blacklist", status: "error", note: { kind: "error", reason: frozen.reason } });
  }

  const acc: TronAccount | undefined = account.ok ? account.value : undefined;
  const indexed = !transfers.ok && !monitoring
    ? await readTronTransferIndex(address).catch(() => undefined)
    : undefined;
  const txs: UsdtTransfer[] = transfers.ok ? transfers.value.transfers : indexed?.transfers ?? [];
  const conflicts = transfers.ok ? transfers.value.conflicts : undefined;
  const counterparties = aggregateCounterparties(address, txs).filter((c) => c.address !== USDT_CONTRACT);
  const transactionIndexes = new Map<string, number[]>();
  txs.forEach((tx, index) => {
    const other = tx.from === address ? tx.to : tx.from;
    if (other === address || tx.amount <= 0) return;
    const indexes = transactionIndexes.get(other);
    if (indexes) indexes.push(index);
    else transactionIndexes.set(other, [index]);
  });

  const usdtIn = sumUsdt(txs.filter(t => t.to === address));
  const usdtOut = sumUsdt(txs.filter(t => t.from === address));
  const times = txs.map((t) => t.timestamp);
  const truncated = transfers.ok && transfers.value.truncated;

  const facts: AddressFacts = {
    activated: txs.length > 0 ? true : acc?.exists,
    activatedAt: acc?.createTime,
    firstSeen: scope?.from === undefined && times.length ? Math.min(...times) : undefined,
    lastSeen: times.length ? Math.max(...times) : undefined,
    trxBalance: acc?.trxBalance,
    usdtBalance: balance.ok ? balance.value : undefined,
    transfersAnalyzed: txs.length,
    historyStatus: transfers.ok || indexed ? "checked" : "error",
    ...(indexed && { indexedHistory: {
      windowStart: indexed.windowStart, windowEnd: indexed.windowEnd, updatedAt: indexed.updatedAt,
    } }),
    windowFrom: times.length ? Math.min(...times) : undefined,
    windowTo: times.length ? Math.max(...times) : undefined,
    windowTruncated: truncated,
    usdtIn,
    usdtOut,
  };

  /* 4. Контрагенты 1 хоп: OFAC для всех, блэклист — для крупнейших */
  const ofacPartyEvidence: RiskEvidence[] = [];
  for (const c of counterparties) {
    c.serviceLabels = monitoring ? [] : serviceLookup(c.address);
    if (c.serviceLabels.length) c.flags.push("SERVICE_LIST");
    const hit = ofacLookup(c.address);
    if (hit) {
      c.flags.push("OFAC_SDN");
      c.ofacName = hit.name;
      ofacPartyEvidence.push(ofacEvidence(c.address, hit.uid));
    }
  }
  counterparties.forEach((c) => { c.blacklistStatus = "not_checked"; });
  const top = counterparties.slice(0, COUNTERPARTIES_TO_CHECK);
  const frozenChecks = await Promise.all(top.map((c) => settle(isUsdtBlacklisted(c.address).then(value => value ? blacklistEvidence(c.address) : null))));
  const frozenPartyEvidence: RiskEvidence[] = [];
  top.forEach((c, i) => {
    const r = frozenChecks[i];
    c.blacklistStatus = r.ok ? "checked" : "error";
    if (r.ok && r.value) {
      c.flags.push("USDT_FROZEN");
      frozenPartyEvidence.push(r.value);
    }
  });

  const checked = frozenChecks.filter((r) => r.ok).length;
  // A reason that a retry can fix comes first: the advice then suggests a quick retry.
  const blacklistFailures = [frozen, ...frozenChecks].flatMap((r) => r.ok ? [] : [r.reason]);
  const blacklistFailure = blacklistFailures.find(isTransient) ?? blacklistFailures[0];
  const blacklistSource = sources.find((s) => s.id === "tether_blacklist")!;
  blacklistSource.status = blacklistFailure ? "error" : "checked";
  blacklistSource.note = {
    kind: "blacklist_coverage", addressChecked: frozen.ok, checked, attempted: top.length, total: counterparties.length,
    ...(blacklistFailure && { reason: blacklistFailure }),
  };

  const serviceParties = counterparties.filter((c) => c.serviceLabels?.length && c.inUsdt + c.outUsdt >= 1);
  if (serviceParties.length) flags.push({
    code: "SERVICE_COUNTERPARTY", source: "services", severity: "info",
    params: { count: serviceParties.length, name: [...new Set(serviceParties.flatMap((c) => c.serviceLabels ?? []))].join("; "), amount: serviceParties.reduce((sum, c) => sum + c.inUsdt + c.outUsdt, 0) },
    evidence: [counterpartyTransactions(serviceParties.map(c => c.address), transactionIndexes), ...serviceParties.map(c => serviceEvidence(c.address, c.serviceLabels ?? []))],
  });

  const ofacParties = counterparties.filter((c) => c.flags.includes("OFAC_SDN"));
  if (ofacParties.length) {
    const vol = ofacParties.reduce((s, c) => s + c.inUsdt + c.outUsdt, 0);
    flags.push({
      code: "OFAC_COUNTERPARTY",
      source: "ofac_sdn",
      severity: "high",
      params: { count: ofacParties.length, amount: vol, name: ofacParties[0].ofacName },
      evidence: [counterpartyTransactions(ofacParties.map(c => c.address), transactionIndexes), ...ofacPartyEvidence],
    });
  }

  const frozenParties = counterparties.filter((c) => c.flags.includes("USDT_FROZEN"));
  if (frozenParties.length) {
    const vol = frozenParties.reduce((s, c) => s + c.inUsdt + c.outUsdt, 0);
    const share = usdtIn + usdtOut > 0 ? vol / (usdtIn + usdtOut) : 0;
    flags.push({
      code: "FROZEN_COUNTERPARTY",
      source: "tether_blacklist",
      severity: share >= 0.2 ? "high" : "medium",
      params: { count: frozenParties.length, amount: vol, share: Math.round(share * 100) },
      evidence: [counterpartyTransactions(frozenParties.map(c => c.address), transactionIndexes), ...frozenPartyEvidence],
    });
  }

  /* 5. Эвристики */
  const age = ageFlag(facts.activatedAt ?? (!truncated && scope?.from === undefined ? facts.firstSeen : undefined));
  if (age) flags.push({ ...age, evidence: [facts.activatedAt
    ? { kind: "activation", timestamp: facts.activatedAt }
    : { kind: "transactions", indexes: [txs.findIndex(tx => tx.timestamp === facts.firstSeen)] }] });
  const pass = passThroughFlag(usdtIn, usdtOut, facts.usdtBalance);
  if (pass) flags.push({ ...pass, evidence: [{ kind: "window" }] });
  const service = serviceVolumeFlag(usdtIn, usdtOut);
  if (service) flags.push({ ...service, evidence: [{ kind: "window" }] });
  const poison = poisoningFlag(txs, counterparties);
  if (poison) flags.push(poison);

  if (conflicts?.length) {
    sources.push({ id: "onchain", status: "error", note: { kind: "transfer_conflicts", excluded: conflicts.length, retained: txs.length } });
  } else if (account.ok && transfers.ok && balance.ok) {
    sources.push({
      id: "onchain",
      status: "checked",
      note: txs.length
        ? { kind: "transfers", count: txs.length, truncated, from: facts.windowFrom!, to: facts.windowTo! }
        : { kind: "no_transfers", truncated },
    });
  } else {
    // Name the failed TronGrid requests, so a missing balance is not reported as missing history.
    const failed = ([["history", transfers], ["account", account], ["balance", balance]] as const)
      .flatMap(([part, r]) => r.ok ? [] : [{ part, reason: r.reason }]);
    sources.push({ id: "onchain", status: "error", note: { kind: "error", parts: failed } });
  }

  // "unavailable" sources are listed as not checked but do not make the report incomplete.
  const complete = sources.every((s) => s.status !== "error") && (scope?.from === undefined || !truncated);
  const score = scoreFromFlags(flags);
  const level = levelFromScore(score);

  return {
    id: address,
    chain: "tron",
    address,
    score,
    level,
    verdict: verdictFor(level, flags, facts, complete),
    complete,
    methodologyVersion: "tron-v2",
    ...(monitoring && { coverage: "monitoring_ofac_onchain" as const }),
    ...(nativeTrxHistory && { nativeTrxHistory }),
    ...(conflicts?.length && { tronTransferConflicts: conflicts }),
    evidence: txs.map(t => ({
      txId: t.txId, timestamp: t.timestamp,
      direction: t.to === address && t.from === address ? "self" as const : t.to === address ? "incoming" as const : "outgoing" as const,
      amount: t.amount, asset: "USDT" as const, from: [t.from], to: [t.to], attribution: "direct" as const,
      ...(t.amountUnits !== undefined && { amountUnits: t.amountUnits }),
      ...(t.eventIndex !== undefined && { eventIndex: t.eventIndex }),
    })),
    entity,
    watchlist,
    flags: flags.sort((a, b) => WEIGHT[b.severity] - WEIGHT[a.severity]),
    facts,
    counterparties: counterparties.slice(0, COUNTERPARTIES_TO_SHOW),
    sources,
    generatedAt: new Date().toISOString(),
  };
}

function verdictFor(level: RiskLevel, flags: RiskFlag[], facts: AddressFacts, complete: boolean): VerdictCode {
  const has = (code: string) => flags.some((f) => f.code === code);
  if (has("OFAC_SDN_MATCH")) return "sanctioned";
  if (flags.some((f) => f.code === "WATCHLIST_MATCH" && f.params.sanctioned)) return "sanctioned_intl";
  if (has("USDT_FROZEN")) return "frozen";
  if (level === "high") return "high";
  if (level === "medium") return "medium";
  if (!complete) return "insufficient";
  if (has("SERVICE_MATCH")) return "service";
  if (facts.activated === false) return "unused";
  return "clean";
}
