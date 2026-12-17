import { fmtDate, fmtDateTime, fmtUsdt, getDict, plural, sourceDisplayName, type Lang } from "@/lib/i18n";
import type { AddressCheck } from "@/lib/chains/tron";
import type { Counterparty, RiskFlag, RiskReport, SourceErrorReason, SourceStatus } from "@/lib/risk/types";
import { transactionUrl } from "@/lib/risk/evidence";
import { transientFailure } from "@/lib/risk/source-errors";

/** Тексты отчёта из кодов движка — для сайта и PDF. */

const KEY_TRANSACTION_LIMIT = 8;

export function reportPresentation(report: RiskReport, lang: Lang, savedSnapshotId?: string) {
  const d = getDict(lang);
  const ru = lang === "ru";
  const btc = report.chain === "bitcoin";
  const risks = report.flags.filter(flag => flag.severity !== "info");
  const notes = report.flags.filter(flag => flag.severity === "info");
  const evidence = report.evidence ?? [];
  const keyByUrl = new Map<string, { txId: string; href: string; timestamp?: number }>();
  for (const flag of [...risks, ...notes]) {
    for (const ref of flag.evidence ?? []) {
      if (ref.kind !== "transactions") continue;
      for (const index of ref.indexes) {
        const tx = evidence[index];
        if (tx && keyByUrl.size < KEY_TRANSACTION_LIMIT) {
          const href = transactionUrl(tx);
          keyByUrl.set(href, { txId: tx.txId, href, timestamp: tx.timestamp });
        }
      }
    }
  }
  for (const tx of [...evidence].sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))) {
    if (keyByUrl.size >= KEY_TRANSACTION_LIMIT) break;
    const href = transactionUrl(tx);
    if (!keyByUrl.has(href)) keyByUrl.set(href, { txId: tx.txId, href, timestamp: tx.timestamp });
  }

  // state and note are the two halves of text, for a page that shows the state as a badge.
  const sources: { id: SourceStatus["id"]; label: string; status: SourceStatus["status"] | "unknown"; state: string; note: string; text: string }[] = report.sources.map(source => {
    const label = sourceDisplayName(source.id, report.chain, lang);
    const state = source.status === "checked" ? (ru ? "проверено" : "checked")
      : source.status === "unavailable" ? (ru ? "не проверено" : "not checked")
      : (ru ? "ошибка" : "error");
    const note = sourceNoteText(source, lang, report.chain);
    return { id: source.id, label, status: source.status, state, note, text: `${state} · ${note}` };
  });
  const monitoring = report.coverage === "monitoring_ofac_onchain";
  if (!monitoring && !sources.some(source => source.id === "services")) {
    // The engine records this source only when the label catalogue is loaded (engine.ts, bitcoin-engine.ts).
    const note = ru ? "каталог меток не загружен" : "label catalogue not loaded";
    sources.push({ id: "services", label: d.sourceName.services, status: "unknown", state: ru ? "нет данных" : "no data", note, text: note });
  }
  const failed = sources.filter(source => source.status === "error");
  const partial = report.complete ? undefined : failed.length
    ? (ru ? `Неполная проверка. Ошибки источников: ${failed.map(source => source.label).join(", ")}.`
      : `Incomplete check. Source errors: ${failed.map(source => source.label).join(", ")}.`)
    : (ru ? "Неполная проверка." : "Incomplete check.");
  // Optional sources skipped for a lasting reason: the check stays complete, but the gap is named.
  const unchecked = sources.filter(source => source.status === "unavailable").map(source => source.label).join(", ");

  return {
    snapshotId: report.id !== report.address ? report.id : savedSnapshotId,
    methodology: report.methodologyVersion ?? d.report.methodologyUnknown,
    network: btc ? "Bitcoin (BTC)" : "TRON (USDT-TRC20)",
    score: report.verdict === "insufficient" ? null : report.score,
    coverageStatus: (report.complete
      ? (ru ? "Проверка выполнена в рамках указанного охвата." : "Check completed within the stated scope.")
      : (ru ? "Проверка выполнена частично." : "Check completed with gaps."))
      + (unchecked ? (ru ? ` Не проверено: ${unchecked}.` : ` Not checked: ${unchecked}.`) : ""),
    partial,
    historyWindow: historyWindowText(report, lang),
    noCounterparties: report.facts.historyStatus === "error"
      ? (ru ? "История недоступна для определения контрагентов." : "The history needed to identify counterparties is unavailable.")
      : (ru ? "В окне проверки контрагенты не определены." : "No counterparties were identified in the check window."),
    limitedHistory: report.facts.windowTruncated
      ? (ru ? "Выборка истории ограничена." : "Transaction history was sampled.")
      : undefined,
    sources,
    risks,
    notes,
    keyTransactions: [...keyByUrl.values()],
  };
}

export function riskEvidenceItems(flag: RiskFlag, report: RiskReport, lang: Lang) {
  const ru = lang === "ru";
  const items: { label: string; href?: string }[] = [];
  const transactions = new Map<string, { label: string; href: string }>();
  for (const ref of flag.evidence ?? []) {
    switch (ref.kind) {
      case "transactions":
        for (const index of ref.indexes) {
          const tx = report.evidence?.[index];
          if (tx) {
            const href = transactionUrl(tx);
            transactions.set(href, { label: `${tx.asset} · ${tx.txId}`, href });
          }
        }
        break;
      case "ofac":
        items.push({ label: `OFAC SDN #${ref.uid} · ${ref.address}${ref.publishDate ? ` · ${ref.publishDate}` : ""}`,
          href: "https://sanctionssearch.ofac.treas.gov/" });
        break;
      case "watchlist": // saved reports only (OpenSanctions)
        items.push({ label: ["OpenSanctions", ref.walletId, ref.address, ...ref.datasets].filter(Boolean).join(" · "),
          href: ref.walletId ? `https://www.opensanctions.org/entities/${encodeURIComponent(ref.walletId)}/` : undefined });
        break;
      case "service":
        items.push({ label: `${ru ? "Каталог сервисов" : "Service catalogue"} · ${ref.address} · ${ref.labels.join("; ")} · ${ref.importedAt}` });
        break;
      case "tether":
        items.push({ label: `Tether · isBlackListed · ${ref.address} · ${ref.checkedAt}`,
          href: `https://tronscan.org/#/contract/${encodeURIComponent(ref.contract)}` });
        break;
      case "activation":
        items.push({ label: `${ru ? "Активация аккаунта TRON" : "TRON account activation"} · ${fmtDate(ref.timestamp, lang)}`,
          href: `https://tronscan.org/#/address/${encodeURIComponent(report.address)}` });
        break;
      case "window":
        items.push({ label: historyWindowText(report, lang) });
        break;
    }
  }
  const links = [...transactions.values()];
  return [...links.slice(0, 1), ...items, ...links.slice(1)];
}

export function reportScoringNote(report: RiskReport, lang: Lang): string | undefined {
  if (report.methodologyVersion === "tron-v2" || report.methodologyVersion === "btc-v2") {
    return lang === "ru" ? "Метки сервисов дают 0 баллов." : "Service labels contribute zero points.";
  }
  if (report.methodologyVersion === "tron-v1" || report.methodologyVersion === "btc-v1") {
    return lang === "ru"
      ? "Сохранённая оценка рассчитана по прежней методике. Метка адреса давала 90 баллов, метка контрагента — 45."
      : "The stored score uses the previous methodology. An address label carried 90 points and a counterparty label carried 45.";
  }
}

export function flagText(flag: RiskFlag, lang: Lang, chain: RiskReport["chain"] = "tron"): { title: string; detail?: string } {
  const text = baseFlagText(flag, lang, chain);
  return chain === "bitcoin" ? { ...text, detail: text.detail?.replace(/USDT/g, "BTC") } : text;
}
function baseFlagText(flag: RiskFlag, lang: Lang, chain: RiskReport["chain"]): { title: string; detail?: string } {
  const d = getDict(lang);
  const p = flag.params;
  const u = (n?: number) => (n === undefined ? "" : chain === "bitcoin" ? n.toLocaleString(d.locale, { maximumFractionDigits: 8 }) : fmtUsdt(n, lang));
  switch (flag.code) {
    case "SERVICE_MATCH":
      return { title: d.flag.SERVICE_MATCH.title, detail: d.flag.SERVICE_MATCH.detail(p.name ?? "—") };
    case "SERVICE_COUNTERPARTY":
      return { title: d.flag.SERVICE_COUNTERPARTY.title(p.count ?? 0), detail: d.flag.SERVICE_COUNTERPARTY.detail(p.name ?? "—", u(p.amount)) };
    case "OFAC_SDN_MATCH":
      return {
        title: d.flag.OFAC_SDN_MATCH.title,
        detail: d.flag.OFAC_SDN_MATCH.detail({ name: p.name ?? "—", programs: describePrograms(p.programs ?? [], lang), uid: p.uid ?? 0 }),
      };
    case "WATCHLIST_MATCH":
      return {
        title: d.flag.WATCHLIST_MATCH.title(p.sanctioned ?? false),
        detail: d.flag.WATCHLIST_MATCH.detail({ name: p.name, count: p.count ?? 0 }),
      };
    case "USDT_FROZEN":
      return { title: d.flag.USDT_FROZEN.title, detail: d.flag.USDT_FROZEN.detail({ amount: p.amount !== undefined ? u(p.amount) : undefined }) };
    case "OFAC_COUNTERPARTY":
      return { title: d.flag.OFAC_COUNTERPARTY.title(p.count ?? 0), detail: d.flag.OFAC_COUNTERPARTY.detail({ amount: u(p.amount), name: p.name }) };
    case "FROZEN_COUNTERPARTY":
      return { title: d.flag.FROZEN_COUNTERPARTY.title(p.count ?? 0), detail: d.flag.FROZEN_COUNTERPARTY.detail({ amount: u(p.amount), share: p.share ?? 0 }) };
    case "NEW_ADDRESS":
      return { title: d.flag.NEW_ADDRESS.title(p.days ?? 0), detail: d.flag.NEW_ADDRESS.detail };
    case "YOUNG_ADDRESS":
      return { title: d.flag.YOUNG_ADDRESS.title(p.days ?? 0), detail: d.flag.YOUNG_ADDRESS.detail };
    case "PASS_THROUGH":
      return { title: d.flag.PASS_THROUGH.title, detail: d.flag.PASS_THROUGH.detail({ usdtIn: u(p.usdtIn), usdtOut: u(p.usdtOut) }) };
    case "SERVICE_SCALE_VOLUME":
      return { title: d.flag.SERVICE_SCALE_VOLUME.title, detail: d.flag.SERVICE_SCALE_VOLUME.detail({ threshold: u(p.threshold) }) };
    case "ADDRESS_POISONING_SEEN":
      return { title: d.flag.ADDRESS_POISONING_SEEN.title(p.count ?? 0), detail: d.flag.ADDRESS_POISONING_SEEN.detail };
  }
}

export function describePrograms(programs: string[], lang: Lang): string {
  const map = getDict(lang).programs;
  return [...new Set(programs.map((p) => map[p] ?? p))].join(", ");
}

export function historyWindowText(report: RiskReport, lang: Lang): string {
  const { facts, chain, sources } = report;
  const ru = lang === "ru";
  const asset = chain === "bitcoin" ? "BTC" : "USDT";
  if (facts.indexedHistory) {
    const { windowStart, windowEnd, updatedAt } = facts.indexedHistory;
    const from = fmtDate(windowStart, lang);
    const to = fmtDate(windowEnd, lang);
    const updated = fmtDateTime(updatedAt, lang);
    return ru
      ? `Сохранённая история USDT за ${from} — ${to} · Обновлено ${updated} UTC · Записей в индексе: ${facts.transfersAnalyzed}.`
      : `Saved USDT history for ${from} to ${to}. Updated ${updated} UTC. Indexed records: ${facts.transfersAnalyzed}.`;
  }
  const onchainError = sources.some((source) => source.id === "onchain" && source.status === "error");
  if (facts.historyStatus === "error" || (!facts.historyStatus && !facts.transfersAnalyzed && onchainError)) {
    return ru ? `История ${asset} недоступна.` : `${asset} history is unavailable.`;
  }
  if (!facts.transfersAnalyzed) {
    if (facts.windowTruncated) {
      return ru
        ? `В пределах лимита выборки операций ${asset} не найдено. Проверка истории ограничена.`
        : `No ${asset} activity found within the sampling limit. History coverage is limited.`;
    }
    return chain === "bitcoin"
      ? (ru ? "Подтверждённых транзакций BTC нет." : "There are no confirmed BTC transactions.")
      : getDict(lang).report.facts.noTransfers;
  }
  const from = fmtDate(facts.windowFrom, lang);
  const to = fmtDate(facts.windowTo, lang);
  if (chain === "bitcoin") {
    const count = facts.transfersAnalyzed;
    return ru
      ? `Транзакций BTC в выборке: ${count} (${from} — ${to}).${facts.windowTruncated ? " Проверка истории ограничена." : ""}`
      : `BTC transactions sampled: ${count} (${from} to ${to}).${facts.windowTruncated ? " History coverage is limited." : ""}`;
  }
  return getDict(lang).report.facts.windowNote(facts.transfersAnalyzed, facts.windowTruncated, from, to);
}

export function sourceNoteText(s: SourceStatus, lang: Lang, chain: RiskReport["chain"] = "tron", snapshotAt?: string): string {
  const base = baseSourceNoteText(s, lang);
  const text = snapshotAt ? `${base} · ${lang === "ru" ? "снимок отчёта" : "report snapshot"}: ${new Date(snapshotAt).toISOString()}` : base;
  return chain === "bitcoin" ? text.replace(/TRON/g, "Bitcoin").replace(/USDT/g, "BTC") : text;
}
function baseSourceNoteText(s: SourceStatus, lang: Lang): string {
  const d = getDict(lang);
  const n = s.note;
  switch (n.kind) {
    case "services":
      return d.sourceNote.services(n.count, n.importedAt);
    case "opensanctions": // saved reports only
      return d.sourceNote.opensanctions(n.matched);
    case "ofac": {
      const text = d.sourceNote.ofac(n.publishDate ? fmtDate(Date.parse(n.publishDate), lang) : "—", n.count);
      return s.status === "error" ? `${text}; ${d.sourceNote.ofacStale}` : text;
    }
    case "blacklist_coverage": {
      const text = d.sourceNote.blacklist_coverage(n.addressChecked, n.checked, n.attempted, n.total);
      return n.reason ? `${text} ${d.sourceNote.cause(d.sourceNote.reason[n.reason])}` : text;
    }
    case "checked_now":
      return d.sourceNote.checked_now;
    case "transfers":
      return d.sourceNote.transfers(n.count, n.truncated, fmtDate(n.from, lang), fmtDate(n.to, lang));
    case "transfer_conflicts":
      return lang === "ru"
        ? `События USDT с расхождениями: ${n.excluded}. В итогах учтено переводов: ${n.retained}.`
        : `Disputed USDT events: ${n.excluded}. Transfers included in totals: ${n.retained}.`;
    case "no_transfers":
      if (n.truncated) {
        return lang === "ru"
          ? "Переводов USDT в пределах лимита выборки не найдено."
          : "No USDT transfers found within the sampling limit.";
      }
      return d.sourceNote.no_transfers;
    case "error": {
      const reason = n.reason ? d.sourceNote.reason[n.reason] : undefined;
      if (n.parts?.length) {
        // One shared reason closes the line; different reasons follow each failed part.
        const shared = n.parts.every(p => p.reason === n.parts![0].reason);
        const label = (text: string, failed?: SourceErrorReason) => failed && !shared ? `${text} (${d.sourceNote.reason[failed]})` : text;
        const history = n.parts.find(p => p.part === "history");
        // The history comes first: the USDT totals depend on it.
        const parts = [label(d.sourceNote.history(!history), history?.reason),
          ...n.parts.flatMap(p => p.part === "history" ? [] : [label(d.sourceNote.partMissing[p.part], p.reason)])].join(", ");
        return shared ? `${parts} (${d.sourceNote.reason[n.parts[0].reason]})` : parts;
      }
      return reason ?? d.sourceNote.error;
    }
  }
}

/** USDT totals come from the transfer history, so they are shown unless the history request failed. */
export function usdtTotalsAvailable(report: Pick<RiskReport, "sources">): boolean {
  const onchain = report.sources.find(source => source.id === "onchain");
  if (onchain?.status !== "error") return true;
  return onchain.note.kind === "error" && !!onchain.note.parts?.length && !onchain.note.parts.some(p => p.part === "history");
}

const SEVERITY_RANK = { high: 3, medium: 2, low: 1, info: 0 } as const;

/** The finding that names a high or medium verdict: «Высокий риск: крупный контрагент заморожен Tether». */
function verdictReason(report: RiskReport, lang: Lang): string | undefined {
  if (report.verdict !== "high" && report.verdict !== "medium") return undefined;
  const d = getDict(lang);
  const top = report.flags.filter(flag => flag.severity !== "info" && d.report.verdictReason[flag.code])
    .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])[0];
  return top && d.report.verdictReason[top.code](top.params.count ?? 1);
}

export function verdictText(report: RiskReport, lang: Lang): string {
  const d = getDict(lang);
  const reason = verdictReason(report, lang);
  return reason ? `${d.level[report.level]}: ${reason}` : d.verdict[report.verdict];
}

/**
 * The verdict as a heading: its first sentence (the rest goes under it), and a short form for the phone, where the level pill
 * already says «Высокий риск»: «Крупный контрагент заморожен Tether».
 */
export function verdictHeadline(report: RiskReport, lang: Lang): { title: string; rest?: string; short: string } {
  const verdict = verdictText(report, lang);
  const cut = verdict.indexOf(". ");
  const title = cut < 0 ? verdict : verdict.slice(0, cut + 1);
  const reason = verdictReason(report, lang);
  return { title, rest: cut < 0 ? undefined : verdict.slice(cut + 2), short: reason ? reason[0].toUpperCase() + reason.slice(1) : title };
}

export function adviceFor(report: RiskReport, lang: Lang): { title: string; steps: string[] } {
  const d = getDict(lang);
  if (report.verdict === "sanctioned" || report.verdict === "sanctioned_intl") return d.advice.sanctioned;
  if (report.verdict === "service") return d.advice.service;
  if (report.verdict === "frozen") return d.advice.frozen;
  if (report.level === "high") return d.advice.high;
  if (report.level === "medium") return d.advice.medium;
  if (!report.complete) return transientFailure(report.sources) ? d.advice.insufficient : d.advice.insufficientLater;
  return d.advice.low;
}

/** Retry advice under the incomplete-check notice: a transient source failure clears in a minute, a lasting one later. */
export function partialAdvice(report: RiskReport, lang: Lang): string {
  const r = getDict(lang).report;
  return transientFailure(report.sources) ? r.partialAdvice : r.partialAdviceLater;
}

/** Browser tab title. Sanctions, frozen USDT and missing data outrank the risk level, also in an incomplete report. */
export function reportTabTitle(report: Pick<RiskReport, "verdict" | "level" | "address">, lang: Lang): string {
  const d = getDict(lang);
  const label = d.report.tabVerdict[report.verdict] ?? d.level[report.level];
  return `${d.report.tabTitle(label, `${report.address.slice(0, 6)}…${report.address.slice(-4)}`)} — ${d.site.name}`;
}

/** «2 фактора · 1 наблюдение»: factors move the score, observations do not. */
export function findingsSummary(report: RiskReport, lang: Lang): string {
  const d = getDict(lang);
  const factors = report.flags.filter((f) => f.severity !== "info").length;
  const notes = report.flags.length - factors;
  const parts: string[] = [];
  if (factors) parts.push(`${factors} ${plural(factors, d.report.summary.factor, lang)}`);
  if (notes) parts.push(`${notes} ${plural(notes, d.report.summary.info, lang)}`);
  return parts.length ? parts.join(" · ") : d.report.summary.none;
}

/** A short date for tiles and rows: «02.10.2026»; English keeps «Oct 2, 2026», as short and not ambiguous. Dates are UTC. */
export function compactDate(ms: number | undefined, lang: Lang): string {
  if (!ms) return "—";
  return lang === "ru" ? new Date(ms).toLocaleDateString("ru-RU", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }) : fmtDate(ms, lang);
}

/** «8A0C-6F1E»: the report's number on the page and in the PDF, the first eight characters of its ID (the whole ID is listed too). */
export function reportNumber(id: string): string {
  return `${id.slice(0, 4)}-${id.slice(4, 8)}`.toUpperCase();
}

/** «16.12.2026 14:40» (UTC) for a transfer row; the report's checked line puts a comma between. */
export function compactDateTime(ms: number, lang: Lang, separator = "\u00a0"): string {
  const time = new Date(ms).toLocaleTimeString("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });
  return `${compactDate(ms, lang)}${separator}${time}`;
}

/** The transfer window: «01–16.12.2026», «28.11–16.12.2026»; English «Dec 1 – 16, 2026». */
export function windowRange(from: number | undefined, to: number | undefined, lang: Lang): string | undefined {
  if (!from || !to) return undefined;
  if (lang !== "ru") return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).formatRange(from, to);
  const a = compactDate(from, lang), b = compactDate(to, lang);
  if (a === b) return a;
  const [day, month, year] = a.split(".");
  const [, toMonth, toYear] = b.split(".");
  return year !== toYear ? `${a}–${b}` : month !== toMonth ? `${day}.${month}–${b}` : `${day}–${b}`;
}

export type FindingGround = { key: string; text: string; hash?: string; href?: string };

/** Grounds of a finding on the page: its transfers as «date · → amount» with the hash, then the other records (OFAC entry, Tether check…). */
export function findingGrounds(flag: RiskFlag, report: RiskReport, lang: Lang): FindingGround[] {
  const locale = getDict(lang).locale;
  const transfers = new Map<string, FindingGround>();
  for (const ref of flag.evidence ?? []) {
    if (ref.kind !== "transactions") continue;
    for (const index of ref.indexes) {
      const tx = report.evidence?.[index];
      if (!tx) continue;
      const href = transactionUrl(tx);
      const arrow = tx.direction === "incoming" ? "←" : tx.direction === "outgoing" ? "→" : "↔";
      const amount = `${arrow} ${tx.amount.toLocaleString(locale, { maximumFractionDigits: tx.asset === "BTC" ? 8 : 2 })}\u00a0${tx.asset}`;
      transfers.set(href, { key: href, text: tx.timestamp ? `${compactDateTime(tx.timestamp, lang)} · ${amount}` : amount, hash: tx.txId, href });
    }
  }
  const others = riskEvidenceItems(flag, report, lang).filter(item => !item.href || !transfers.has(item.href))
    .map((item, index) => ({ key: `record-${index}`, text: item.label, href: item.href }));
  return [...transfers.values(), ...others];
}

/** A counterparty's caption: frozen by Tether and OFAC first, then service labels. A wallet without either has none. */
export function counterpartyCaption(c: Pick<Counterparty, "flags" | "serviceLabels">, lang: Lang): string | undefined {
  const n = getDict(lang).report.names;
  if (c.flags.includes("USDT_FROZEN")) return n.frozen;
  if (c.flags.includes("OFAC_SDN")) return n.ofac;
  return c.serviceLabels?.length ? c.serviceLabels.join(", ") : undefined;
}

/** Текст ошибки валидации адреса по коду. */
export function addressErrorText(check: Extract<AddressCheck, { ok: false }>, lang: Lang): string {
  const e = getDict(lang).form.errors;
  return check.error === "bad_length" ? e.bad_length(check.length ?? 0) : e[check.error];
}

/** Название страны по ISO-коду на языке интерфейса (ir → «Иран» / «Iran»). */
export function countryName(code: string, lang: Lang): string {
  try {
    const name = new Intl.DisplayNames([getDict(lang).locale], { type: "region" }).of(code.toUpperCase());
    return name && name !== code.toUpperCase() ? name : code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}
