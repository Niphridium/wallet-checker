import "server-only";
import { SERVICE_META, serviceLookup } from "@/lib/sources/services";
import { currentOfac } from "@/lib/ofac/runtime";
import { screenWallet, type WalletScreening } from "@/lib/sources/opensanctions";
import {
  getAccount,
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
import type { AddressFacts, RiskFlag, RiskLevel, RiskReport, SourceStatus, VerdictCode } from "@/lib/risk/types";

const MAX_TRANSFERS = 400;
const COUNTERPARTIES_TO_CHECK = process.env.TRONGRID_API_KEY ? 10 : 6;
const COUNTERPARTIES_TO_SHOW = 12;

export { levelFromScore, scoreFromFlags } from "./scoring";
import { levelFromScore, scoreFromFlags, WEIGHT } from "./scoring";
import { buildBitcoinReport } from "./bitcoin-engine";

async function settle<T>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    return { ok: true, value: await p };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/* --- короткий кэш, чтобы обновление страницы не гоняло API заново --- */
const CACHE_TTL = 5 * 60_000;
const cache = new Map<string, { at: number; report: Promise<RiskReport> }>();

export function buildReport(address: string, opts: { fresh?: boolean } = {}): Promise<RiskReport> {
  const hit = cache.get(address);
  // «Проверить заново» обходит кэш, но не чаще раза в 20 секунд на адрес
  const ttl = opts.fresh ? 20_000 : CACHE_TTL;
  if (hit && Date.now() - hit.at < ttl) return hit.report;
  const report = /^(bc1|[13])/i.test(address) ? buildBitcoinReport(address) : buildReportUncached(address);
  cache.set(address, { at: Date.now(), report });
  report.catch(() => cache.delete(address));
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return report;
}

async function buildReportUncached(address: string): Promise<RiskReport> {
  const sourceOfac = await currentOfac("tron");
  const ofacLookup = sourceOfac.lookup;
  const flags: RiskFlag[] = [];
  const sources: SourceStatus[] = [];

  const serviceLabels = serviceLookup(address);
  if (serviceLabels.length) flags.push({ code: "SERVICE_MATCH", source: "services", severity: "high", params: { name: serviceLabels.join("; ") } });
  sources.push({ id: "services", status: "checked", note: { kind: "services", count: SERVICE_META.count, importedAt: SERVICE_META.importedAt } });

  /* 1. OFAC — локальная база, мгновенно */
  const ofac = ofacLookup(address);
  if (ofac) {
    flags.push({
      code: "OFAC_SDN_MATCH",
      source: "ofac_sdn",
      severity: "high",
      params: { name: ofac.name, programs: ofac.programs, uid: ofac.uid },
    });
  }
  sources.push({
    id: "ofac_sdn",
    status: sourceOfac.available ? "checked" : "error",
    note: { kind: "ofac", publishDate: sourceOfac.publishDate, count: sourceOfac.count },
  });

  /* 2. Санкционные списки разных стран (OpenSanctions) — параллельно с блокчейном */
  const screening = screenWallet(address);
  const screeningP = screening ? settle(screening) : Promise.resolve(null);

  /* 3. On-chain: блэклист, балансы, история */
  const [screened, frozen, account, balance, transfers] = await Promise.all([
    screeningP,
    settle(isUsdtBlacklisted(address)),
    settle(getAccount(address)),
    settle(getUsdtBalance(address)),
    settle(getUsdtTransfers(address, MAX_TRANSFERS)),
  ]);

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
          });
        }
      }
      sources.push({ id: "opensanctions", status: "checked", note: { kind: "opensanctions", matched: w.matched } });
    } else {
      sources.push({ id: "opensanctions", status: "error", note: { kind: "error" } });
    }
  }

  if (frozen.ok) {
    if (frozen.value) {
      flags.push({
        code: "USDT_FROZEN",
        source: "tether_blacklist",
        severity: "high",
        params: balance.ok ? { amount: balance.value } : {},
      });
    }
    sources.push({ id: "tether_blacklist", status: "checked", note: { kind: "checked_now" } });
  } else {
    sources.push({ id: "tether_blacklist", status: "error", note: { kind: "error" } });
  }

  const acc: TronAccount | undefined = account.ok ? account.value : undefined;
  // TronGrid иногда отдаёт переводы, где адрес не отправитель и не получатель — отбрасываем
  const txs: UsdtTransfer[] = transfers.ok
    ? transfers.value.filter((t) => t.from === address || t.to === address)
    : [];
  const counterparties = aggregateCounterparties(address, txs).filter((c) => c.address !== USDT_CONTRACT);

  const usdtIn = txs.filter((t) => t.to === address).reduce((s, t) => s + t.amount, 0);
  const usdtOut = txs.filter((t) => t.from === address).reduce((s, t) => s + t.amount, 0);
  const times = txs.map((t) => t.timestamp);
  const truncated = txs.length >= MAX_TRANSFERS;

  const facts: AddressFacts = {
    activated: txs.length > 0 ? true : acc?.exists,
    activatedAt: acc?.createTime,
    firstSeen: times.length ? Math.min(...times) : undefined,
    lastSeen: times.length ? Math.max(...times) : undefined,
    trxBalance: acc?.trxBalance,
    usdtBalance: balance.ok ? balance.value : undefined,
    transfersAnalyzed: txs.length,
    windowFrom: times.length ? Math.min(...times) : undefined,
    windowTo: times.length ? Math.max(...times) : undefined,
    windowTruncated: truncated,
    usdtIn,
    usdtOut,
  };

  /* 4. Контрагенты 1 хоп: OFAC для всех, блэклист — для крупнейших */
  for (const c of counterparties) {
    c.serviceLabels = serviceLookup(c.address);
    if (c.serviceLabels.length) c.flags.push("SERVICE_LIST");
    const hit = ofacLookup(c.address);
    if (hit) {
      c.flags.push("OFAC_SDN");
      c.ofacName = hit.name;
    }
  }
  counterparties.forEach((c) => { c.blacklistStatus = "not_checked"; });
  const top = counterparties.slice(0, COUNTERPARTIES_TO_CHECK);
  const frozenChecks = await Promise.all(top.map((c) => settle(isUsdtBlacklisted(c.address))));
  top.forEach((c, i) => {
    const r = frozenChecks[i];
    c.blacklistStatus = r.ok ? "checked" : "error";
    if (r.ok && r.value) c.flags.push("USDT_FROZEN");
  });

  const checked = frozenChecks.filter((r) => r.ok).length;
  const blacklistSource = sources.find((s) => s.id === "tether_blacklist")!;
  blacklistSource.status = frozen.ok && checked === top.length ? "checked" : "error";
  blacklistSource.note = { kind: "blacklist_coverage", addressChecked: frozen.ok, checked, attempted: top.length, total: counterparties.length };

  const serviceParties = counterparties.filter((c) => c.serviceLabels?.length && c.inUsdt + c.outUsdt >= 1);
  if (serviceParties.length) flags.push({ code: "SERVICE_COUNTERPARTY", source: "services", severity: "medium", params: { count: serviceParties.length, name: [...new Set(serviceParties.flatMap((c) => c.serviceLabels ?? []))].join("; "), amount: serviceParties.reduce((sum, c) => sum + c.inUsdt + c.outUsdt, 0) } });

  const ofacParties = counterparties.filter((c) => c.flags.includes("OFAC_SDN"));
  if (ofacParties.length) {
    const vol = ofacParties.reduce((s, c) => s + c.inUsdt + c.outUsdt, 0);
    flags.push({
      code: "OFAC_COUNTERPARTY",
      source: "ofac_sdn",
      severity: "high",
      params: { count: ofacParties.length, amount: vol, name: ofacParties[0].ofacName },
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
    });
  }

  /* 5. Эвристики */
  const age = ageFlag(facts.activatedAt ?? (!truncated ? facts.firstSeen : undefined));
  if (age) flags.push(age);
  const pass = passThroughFlag(usdtIn, usdtOut, facts.usdtBalance);
  if (pass) flags.push(pass);
  const service = serviceVolumeFlag(usdtIn, usdtOut);
  if (service) flags.push(service);
  const poison = poisoningFlag(txs, counterparties);
  if (poison) flags.push(poison);

  if (account.ok && transfers.ok && balance.ok) {
    sources.push({
      id: "onchain",
      status: "checked",
      note: txs.length
        ? { kind: "transfers", count: txs.length, truncated, from: facts.windowFrom!, to: facts.windowTo! }
        : { kind: "no_transfers" },
    });
  } else {
    sources.push({ id: "onchain", status: "error", note: { kind: "error" } });
  }

  const complete = sources.every((s) => s.status === "checked");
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
    methodologyVersion: "tron-v1",
    evidence: txs.map(t => ({ txId: t.txId, timestamp: t.timestamp, direction: t.to === address && t.from === address ? "self" as const : t.to === address ? "incoming" as const : "outgoing" as const, amount: t.amount, asset: "USDT" as const, from: [t.from], to: [t.to], attribution: "direct" as const })),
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
  if (has("SERVICE_MATCH")) return "service";
  if (level === "high") return "high";
  if (level === "medium") return "medium";
  if (!complete) return "insufficient";
  if (facts.activated === false) return "unused";
  return "clean";
}
