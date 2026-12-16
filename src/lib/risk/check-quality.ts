import type { RiskReport, SourceStatus } from "./types";
import type { ReceiptReview } from "../cases/receipt-review";
import { sourceDisplayName, type Lang } from "../i18n";

export type CheckQuality = {
  complete?: boolean;
  sources?: Pick<SourceStatus, "id" | "status">[];
  history?: RiskReport["facts"]["historyStatus"];
  count?: number;
  truncated?: boolean;
  first?: number;
  last?: number;
  period?: RiskReport["historyPeriod"];
};

export function qualityLines(quality: CheckQuality | undefined, chain: RiskReport["chain"], review: ReceiptReview | undefined, lang: Lang, receipts = 0) {
  const ru = lang === "ru";
  const rows = [ru ? "Результат сохранён" : "Result saved"];
  // An optional source that was not checked for a lasting reason leaves the check complete, but is named.
  const unchecked = quality?.sources?.filter(s => s.status === "unavailable").map(s => sourceDisplayName(s.id, chain, lang)).join(", ");
  const coverage = quality?.complete === undefined ? (ru ? "Охват не записан" : "Coverage not recorded")
    : quality.complete ? (ru ? "Запланированные источники проверены" : "Configured sources checked") + (unchecked ? (ru ? ", кроме: " : ", except: ") + unchecked : "")
    : (ru ? "Неполный охват" : "Partial coverage");
  rows.push(coverage);
  if (quality?.period) rows.push((ru ? "Запрошенный период" : "Requested period") + " · " + quality.period.from + " — " + quality.period.to + " UTC");
  if (quality?.history === "error") rows.push(ru ? "История переводов недоступна" : "Transfer history unavailable");
  if (quality?.history === "checked" && quality.count !== undefined) rows.push((ru ? "Записей в полученной истории" : "Records in retrieved history") + " · " + quality.count);
  if (quality?.truncated) rows.push(ru ? "Достигнута граница выборки" : "History sample limit reached");
  const times = [quality?.first, quality?.last].filter((n): n is number => typeof n === "number" && Number.isFinite(new Date(n).getTime()));
  if (times.length) rows.push((ru ? "Даты полученных переводов" : "Observed transfer dates") + " · " + [...new Set(times.map(n => new Date(n).toISOString().slice(0, 10)))].join(" — ") + " UTC");
  if (quality?.sources?.length) {
    for (const { id, status } of quality.sources) {
      const name = sourceDisplayName(id, chain, lang);
      rows.push(name + " · " + (status === "checked" ? (ru ? "проверено" : "checked")
        : status === "unavailable" ? (ru ? "не проверено" : "not checked") : (ru ? "недоступно" : "unavailable")));
    }
  } else rows.push(ru ? "Статусы отдельных источников в этой версии не записаны" : "Individual source statuses were not recorded in this version");
  if (review) {
    const matched = review.results.filter(r => r.status === "matched" || r.status === "saved").length;
    rows.push((ru ? "Квитанции подтверждены в пакетной сверке" : "Receipts matched in batch review") + " · " + matched + " / " + review.results.length);
  } else if (receipts) rows.push((ru ? "Сохранено индивидуальных квитанций" : "Individual receipts saved") + " · " + receipts);
  else rows.push(chain === "bitcoin" ? (ru ? "Сверка по квитанциям TRON к BTC неприменима" : "TRON receipt reconciliation does not apply to BTC")
    : (ru ? "Сверка квитанций не записана" : "No receipt reconciliation recorded"));
  return rows;
}
