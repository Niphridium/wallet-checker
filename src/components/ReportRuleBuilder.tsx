"use client";

import { RuleVersionPanel } from "./RuleVersionPanel";
import { RuleTrace, metricLabels as labels } from "./RuleTrace";
import { useState } from "react";
import type { Lang } from "@/lib/i18n";
import { defaultRules, metrics, runRules, validRules, type Metric, type RuleSet } from "@/lib/risk/decision-rules";

const field = "rounded-lg border border-rule bg-paper p-2 text-sm";
const button = "rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand";

export function ReportRuleBuilder({ facts, lang, saved }: { facts: Record<Metric, number | null>; lang: Lang; saved?: { id: string; token: string } }) {
  const ru = lang === "ru";
  const [rules, setRules] = useState(defaultRules);
  const [result, setResult] = useState<ReturnType<typeof runRules>>();
  const unused = metrics.filter(metric => !rules.conditions.some(row => row.metric === metric));
  function edit(next: RuleSet) { setRules(next); setResult(undefined); }
  return <details className="rounded-xl border border-rule p-4">
    <summary className="cursor-pointer font-semibold">{ru ? "Конструктор правил" : "Rule builder"}</summary>
    <form className="mt-4 space-y-3" onSubmit={event => { event.preventDefault(); if (validRules(rules)) setResult(runRules(rules, facts)); }}>
      <p className="text-sm text-ink-soft">{ru ? "Проверь, при каких условиях этот снимок стоило бы передать аналитику. Пробный запуск использует только данные отчёта." : "Test when this snapshot would need analyst review. The trial uses only the data in this report."}</p>
      <label className="flex flex-wrap items-center gap-2 text-sm">{ru ? "Передать на разбор, если выполнены" : "Flag for review when"}
        <select className={field} value={rules.match} onChange={e => edit({ ...rules, match: e.target.value as RuleSet["match"] })}>
          <option value="any">{ru ? "хотя бы одно условие" : "any condition matches"}</option>
          <option value="all">{ru ? "все условия" : "all conditions match"}</option>
        </select>
      </label>
      {rules.conditions.map((row, i) => <div key={i} className="flex flex-wrap items-center gap-2">
        <select className={field} aria-label={ru ? `Показатель ${i + 1}` : `Metric ${i + 1}`} value={row.metric}
          onChange={e => edit({ ...rules, conditions: rules.conditions.map((c, n) => n === i ? { metric: e.target.value as Metric, minimum: 1 } : c) })}>
          {metrics.filter(metric => metric === row.metric || unused.includes(metric)).map(metric => <option key={metric} value={metric}>{labels[metric][lang]}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm">{ru ? "не меньше" : "at least"}
          <input type="number" required min={0} max={row.metric === "score" ? 100 : Number.MAX_SAFE_INTEGER} step={1} className={field + " w-24"}
            aria-label={ru ? `Порог для «${labels[row.metric].ru}»` : `Threshold for ${labels[row.metric].en}`} value={Number.isNaN(row.minimum) ? "" : row.minimum}
            onChange={e => edit({ ...rules, conditions: rules.conditions.map((c, n) => n === i ? { ...c, minimum: e.target.valueAsNumber } : c) })} />
        </label>
        {rules.conditions.length > 1 && <button type="button" className={button} aria-label={ru ? `Удалить условие ${i + 1}` : `Remove condition ${i + 1}`}
          onClick={() => edit({ ...rules, conditions: rules.conditions.filter((_, n) => n !== i) })}>×</button>}
      </div>)}
      <div className="flex flex-wrap gap-2">
        {unused.length > 0 && <button type="button" className={button} onClick={() => edit({ ...rules, conditions: [...rules.conditions, { metric: unused[0], minimum: 1 }] })}>{ru ? "+ Условие" : "+ Condition"}</button>}
        <button className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-brand-ink">{ru ? "Проверить на снимке" : "Test on snapshot"}</button>

      </div>
    </form>
    {result && <RuleTrace result={result} lang={lang} />}
    {saved && <RuleVersionPanel rules={rules} edit={edit} result={result} saved={saved} lang={lang} />}
  </details>;
}
