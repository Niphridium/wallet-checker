import { useMemo, useState } from "react";
import { fmtDateTime, type Lang } from "@/lib/i18n";
import { shortAddr, type GraphCategoryObservation, type GraphEdge } from "@/lib/risk/graph";
import { categoryNames } from "@/lib/risk/graph-counterparties";
import { graphRouteSelection, indirectGraphRoutes, type GraphRouteSelection } from "@/lib/risk/graph-indirect";
import { formatGraphUnits } from "@/lib/risk/graph-transfer-filter";
import { transactionUrl } from "@/lib/risk/evidence";
import { Button } from "@/components/ui/Button";
import { Field, Select } from "@/components/ui/Field";

function elapsedTime(ms: number, ru: boolean) {
  if (ms < 1000) return ms + (ru ? " мс" : " ms");
  const seconds = Math.floor(ms / 1000);
  const parts = [[Math.floor(seconds / 86400), ru ? "д" : "d"],
    [Math.floor(seconds / 3600) % 24, ru ? "ч" : "h"], [Math.floor(seconds / 60) % 60, ru ? "мин" : "min"],
    [seconds % 60, ru ? "с" : "s"]] as const;
  return parts.filter(([value]) => value > 0).map(([value, unit]) => value + " " + unit).join(" ");
}

export function GraphIndirectExposure({ focus, edges, observations, lang, open, pathAction }: {
  focus: string; edges: GraphEdge[]; observations?: GraphCategoryObservation[]; lang: Lang;
  pathAction?: (selection: GraphRouteSelection) => React.ReactNode;
  open: (edge: GraphEdge, txId: string) => void;
}) {
  const ru = lang === "ru";
  const [expanded, setExpanded] = useState(false);
  const [direction, setDirection] = useState<"in" | "out">("out");
  const [limit, setLimit] = useState(10);
  const [hours, setHours] = useState(0);
  const [category, setCategory] = useState("all");
  const rows = useMemo(() => expanded ? indirectGraphRoutes(focus, direction, edges, observations ?? []) : [],
    [expanded, focus, direction, edges, observations]);
  const matches = rows.filter(row => (!hours || row.gap <= hours * 3600000)
    && (category === "all" || row.categories.some(item => item.category === category)));
  return <details className="mt-2 border-t border-rule" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">{ru ? "Связи через посредника" : "Connections via an intermediary"}</summary>
    {expanded && <div className="space-y-2 text-xs">
      <p className="text-ink-soft">{ru ? "Для каждого пути показана пара переводов с наименьшим интервалом на видимой части графа. Чтобы установить происхождение средств, проверьте обе транзакции."
        : "Each path shows the closest pair of successive transfers on the visible graph. Review both transactions to assess the source of funds."}</p>
      <div className="flex flex-wrap gap-2">{(["out","in"] as const).map(value => <Button key={value} size="sm"
        aria-pressed={direction === value} onClick={() => { setDirection(value); setLimit(10); }}
        className="aria-pressed:border-brand aria-pressed:text-brand">
        {value === "out" ? (ru ? "От адреса" : "From address") : (ru ? "К адресу" : "To address")}</Button>)}</div>
      <Field label={ru ? "Интервал между переводами" : "Time between transfers"}>
        <Select value={hours} onChange={event => { setHours(Number(event.target.value)); setLimit(10); }}>
          <option value={0}>{ru ? "Любой" : "Any"}</option>
          <option value={1}>{ru ? "До 1 часа" : "Up to 1 hour"}</option>
          <option value={24}>{ru ? "До 24 часов" : "Up to 24 hours"}</option>
          <option value={168}>{ru ? "До 7 дней" : "Up to 7 days"}</option>
        </Select>
      </Field>
      <Field label={ru ? "Метка контрагента" : "Counterparty label"}>
        <Select value={category} onChange={event => { setCategory(event.target.value); setLimit(10); }}>
          <option value="all">{ru ? "Все метки" : "All labels"}</option>
          {Object.entries(categoryNames).map(([key, name]) => <option key={key} value={key}>{name[lang]}</option>)}
        </Select>
      </Field>
      {rows.length > 0 && !matches.length && <p role="status">{ru ? "Нет путей с выбранной меткой за этот интервал." : "No paths match this label and time interval."}</p>}
      {!rows.length && <p role="status">{ru ? "Для этого направления в снимке нет пары датированных переводов через посредника к адресу с меткой или от него."
        : "No dated pair of transfers connects this address with a labelled address in this direction."}</p>}
      {matches.length > 0 && <ol className="space-y-2">{matches.slice(0, limit).map(({ first, second, categories, gap }) =>
        <li key={JSON.stringify([first.edge.id, second.edge.id])} className="rounded-md border border-rule p-2">
          <p className="font-semibold">{ru ? "Контрагент" : "Counterparty"} · <span title={categories[0].address}>{shortAddr(categories[0].address)}</span> · {first.edge.asset}</p>
          <ul className="text-ink-soft">{categories.map(item => <li key={item.category}>
            {categoryNames[item.category][lang]} · {item.observedAt && Number.isFinite(Date.parse(item.observedAt))
              ? <>{ru ? "Снимок от" : "Snapshot from"} <time dateTime={item.observedAt}>{fmtDateTime(item.observedAt, lang)} UTC</time></>
              : (ru ? "Дата снимка неизвестна" : "Snapshot date unknown")}
          </li>)}</ul>
          <p>{ru ? "Время между переводами" : "Elapsed time"} · {elapsedTime(gap, ru)}</p>
          <details className="mt-1">
            <summary className="min-h-11 cursor-pointer py-3">{ru ? "Адреса по порядку" : "Addresses in order"}</summary>
            <ol translate="no" className="list-inside list-decimal space-y-1 break-all font-mono">
              {[first.edge.source, first.edge.target, second.edge.target].map(id => <li key={id}>{id.slice(2)}</li>)}
            </ol>
          </details>
          {[first, second].map(({ edge, witness }) => <div key={edge.id} className="mt-1">
            <p title={edge.source.slice(2) + " → " + edge.target.slice(2)}>{shortAddr(edge.source.slice(2))} → {shortAddr(edge.target.slice(2))} · {formatGraphUnits(witness.units, edge.asset!, lang)} {edge.asset}</p>
            <Button variant="quiet" size="sm" onClick={() => open(edge, witness.txId)} className="mr-2">
              {ru ? "Открыть связь" : "Open connection"}</Button>
            <a href={transactionUrl({ asset: edge.asset!, txId: witness.txId })} target="_blank" rel="noreferrer"
              title={witness.txId} className="inline-flex min-h-11 items-center text-brand underline">{shortAddr(witness.txId)}</a>
            {" · "}{fmtDateTime(new Date(witness.time).toISOString(), lang, true)} UTC
          </div>)}
          {pathAction?.(graphRouteSelection(first, second))}
        </li>)}</ol>}
      {matches.length > limit && <Button variant="quiet" size="sm" onClick={() => setLimit(n => n + 10)}>
        {ru ? "Показать ещё" : "Show more"}</Button>}
    </div>}
  </details>;
}
