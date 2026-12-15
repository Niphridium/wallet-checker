import type { Lang } from "@/lib/i18n";
import type { RuleTrial } from "@/lib/risk/decision-rules";

export const metricLabels = {
  score: { ru: "Балл риска", en: "Risk score" },
  highFlags: { ru: "Факторы высокого риска в снимке", en: "High-risk flags in snapshot" },
  counterparties: { ru: "Контрагенты в снимке", en: "Counterparties in snapshot" },
};

export function RuleTrace({ result, lang }: { result: RuleTrial; lang: Lang }) {
  const ru = lang === "ru";
  return <div className="mt-4 border-t border-rule pt-3 text-sm" role="status">
    <p className="font-semibold">{result.hit === null ? (ru ? "Не хватает данных" : "Insufficient data") : result.hit ?
      (ru ? "По правилам требуется разбор" : "Analyst review indicated") : (ru ? "Условия передачи не выполнены" : "Review conditions not met")}</p>
    <ul className="mt-2 space-y-1">{result.trace.map(row => <li key={row.metric}>{metricLabels[row.metric][lang]} ≥ {row.minimum} · {ru ? "в снимке" : "snapshot"} {row.actual ?? "—"} · {row.hit === null ? (ru ? "нет данных" : "unknown") : row.hit ? (ru ? "выполнено" : "matched") : (ru ? "не выполнено" : "unmatched")}</li>)}</ul>
  </div>;
}
