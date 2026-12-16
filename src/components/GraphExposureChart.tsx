import { useMemo, useState } from "react";
import { connectionUsdLabel, displayUsd } from "@/lib/cases/transfer-estimate";
import { fmtDate, getDict, type Lang } from "@/lib/i18n";
import { categoryNames, exposureBasisPoints, exposureBreakdown, type directCounterpartyGroups } from "@/lib/risk/graph-counterparties";
import { exposureCsv } from "@/lib/risk/graph-counterparties-csv";
import { formatGraphUnits, graphVolumeUnits } from "@/lib/risk/graph-transfer-filter";
import { downloadBlob } from "@/lib/browser/download";
import { CHART_SERIES } from "@/lib/ui/palette";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Field";

type Exposure = ReturnType<typeof directCounterpartyGroups>[number];
type Filter = "all" | "labeled" | "unknown";
// Категории — те же цвета, что у значков на графе: санкции, заморозка, сервис.
const colors: Record<string, string> = {
  ofac: CHART_SERIES[2], frozen: CHART_SERIES[4], service: CHART_SERIES[6], unknown: CHART_SERIES[8],
  "frozen+ofac": CHART_SERIES[5], "ofac+service": CHART_SERIES[3], "frozen+service": CHART_SERIES[7], "frozen+ofac+service": CHART_SERIES[1],
};

function sector(start: number, end: number, inner: number, outer: number) {
  const point = (radius: number, degrees: number) => {
    const radians = degrees * Math.PI / 180;
    return [100 + radius * Math.sin(radians), 100 - radius * Math.cos(radians)].join(" ");
  };
  // Two half-arcs also describe a complete ring when the segment covers the entire circle.
  const mid = (start + end) / 2;
  return `M ${point(outer,start)} A ${outer} ${outer} 0 0 1 ${point(outer,mid)} A ${outer} ${outer} 0 0 1 ${point(outer,end)}
    L ${point(inner,end)} A ${inner} ${inner} 0 0 0 ${point(inner,mid)} A ${inner} ${inner} 0 0 0 ${point(inner,start)} Z`;
}

export function GraphExposureChart({ exposure, direction, focus, lang, open }: {
  exposure: Exposure; direction: "in" | "out"; focus: string; lang: Lang; open: (edge: Exposure["groups"][number]["links"][number]["edge"]) => void;
}) {
  const { asset, groups, total, coverage } = exposure;
  const ru = lang === "ru", locale = getDict(lang).locale;
  const [chart, setChart] = useState(true);
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<string>();
  const stats = useMemo(() => exposureBreakdown(exposure), [exposure]);
  const format = (units?: bigint, complete = true) => asset === "USD" ? connectionUsdLabel(units === undefined ? undefined : displayUsd(units, complete), ru) : asset && units !== undefined ? formatGraphUnits(units.toString(), asset, locale) + " " + asset : "—";
  const groupKey = (group: Exposure["groups"][number]) => group.categories.join("+") || "unknown";
  const title = (group: Exposure["groups"][number]) => group.categories.map(key => categoryNames[key][lang]).join(" + ")
    || (ru ? "Без сохранённой категории" : "No saved category");
  const labels = { all: ru ? "Все категории" : "All categories", labeled: ru ? "С меткой" : "Labeled", unknown: ru ? "Без метки" : "Unlabeled" };
  const allowed = (key: string) => filter === "all" || (key === "unknown" ? filter === "unknown" : filter === "labeled");
  const current = groups.find(group => groupKey(group) === selected && allowed(selected));
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 });
  function share(units?: bigint) {
    const points = exposureBasisPoints(units, total);
    if (points === undefined) return "—";
    return !points && units !== undefined && units > BigInt(0) ? "<" + percent.format(0.0001) : percent.format(points / 10000);
  }
  const displayed = groups.filter(group => allowed(groupKey(group)));
  function download() {
    const data = exposureCsv(focus, direction, exposure, displayed);
    downloadBlob(new Blob([data], { type: "text/csv;charset=utf-8" }), `direct-exposure-${focus}-${direction}-${asset ?? "unknown"}.csv`);
  }
  function changeFilter(value: Filter) { setFilter(value); setSelected(undefined); }
  function arc(label: string, start: number, end: number, inner: number, outer: number, color: string, act: () => void, pressed: boolean, faded = false) {
    if (end <= start) return null;
    return <path key={label} role="button" tabIndex={0} aria-label={label} aria-pressed={pressed} fill={color}
      className="cursor-pointer stroke-paper focus-visible:stroke-current" strokeWidth={pressed ? 3 : 1}
      opacity={faded ? 0.28 : 1} d={sector(start, end, inner, outer)} onClick={act} onKeyDown={event => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); act(); }
      }}><title>{label}</title></path>;
  }
  return <section className="mt-2 min-w-0 space-y-2 border-t border-rule pt-2">
    <p className="font-medium">{coverage ? (ru ? "Оценённый объём" : "Valued volume") + " · " + format(total, !coverage.partial && !coverage.missing) : total !== undefined && asset ? format(total) : asset ?? (ru ? "Актив неизвестен" : "Unknown asset")}</p>
    {coverage && <dl className="grid grid-cols-[1fr_auto] gap-x-2 text-xs text-ink-soft">
      <dt>{ru ? "Связи с полной оценкой" : "Fully valued links"}</dt><dd>{coverage.full}</dd>
      <dt>{ru ? "С частичной оценкой" : "Partially valued links"}</dt><dd>{coverage.partial}</dd>
      <dt>{ru ? "Без курса" : "Links without rates"}</dt><dd>{coverage.missing}</dd>
    </dl>}
    <p className="text-xs text-ink-soft">{asset === "BTC" || groups.every(group => group.links.every(link => link.edge.asset === "BTC"))
      ? (ru ? "Транзакции BTC" : "BTC transactions") : (ru ? "Переводы" : "Transfers")} · {stats.count
        ? (stats.count.exact ? "" : ru ? "не менее " : "at least ") + stats.count.count : (ru ? "количество неизвестно" : "count unknown")}</p>
    <p className="text-xs text-ink-soft">{ru ? "Сохранённых хешей" : "Saved hashes"} · {stats.hashes}
      {stats.first !== undefined && stats.last !== undefined && " · " + fmtDate(stats.first, lang)
        + (fmtDate(stats.first, lang) !== fmtDate(stats.last, lang) ? " – " + fmtDate(stats.last, lang) : "") + " UTC"}</p>
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {[true,false].map(value => <Button key={String(value)} size="sm" aria-pressed={chart === value} onClick={() => setChart(value)}
        className="aria-pressed:border-brand aria-pressed:text-brand">{value ? (ru ? "Диаграмма" : "Chart") : (ru ? "Таблица" : "Table")}</Button>)}
      <Select aria-label={ru ? "Фильтр категорий" : "Category filter"} value={filter} onChange={event => changeFilter(event.target.value as Filter)}>
        {(["all","labeled","unknown"] as const).map(key => <option value={key} key={key}>{labels[key]}</option>)}
      </Select>
      <Button variant="quiet" size="sm" disabled={!displayed.length} onClick={download}>{ru ? "Скачать CSV" : "Download CSV"}</Button>
    </div>
    {!coverage && total === undefined && <p className="text-xs text-ink-soft">{ru ? "Для части связей нет суммы, поэтому доли неизвестны." : "Some link amounts are unavailable, so shares are unknown."}</p>}
    {chart && total === BigInt(0) && <p className="text-xs text-ink-soft">{ru ? "Общий объём равен нулю. Доли недоступны." : "Total volume is zero. Shares are unavailable."}</p>}
    {chart && total !== undefined && total > BigInt(0) && <>
      <svg viewBox="0 0 200 200" role="group" aria-label={ru ? "Доли объёма по категориям" : "Volume by category"} className="mx-auto block w-40 max-w-full">
        {arc(labels.labeled, 0, stats.labeledEnd, 49, 69, CHART_SERIES[0], () => changeFilter(filter === "labeled" ? "all" : "labeled"), filter === "labeled")}
        {arc(labels.unknown, stats.labeledEnd, 360, 49, 69, colors.unknown, () => changeFilter(filter === "unknown" ? "all" : "unknown"), filter === "unknown")}
        {stats.segments.map(({key, start, end}) => {
          const group = groups.find(g => groupKey(g) === key)!;
          return arc(title(group) + " · " + share(group.units), start, end, 72, 97, colors[key],
            () => { if (!allowed(key)) setFilter("all"); setSelected(key); }, current === group, !allowed(key));
        })}
        <text x="100" y="100" dominantBaseline="central" textAnchor="middle" className="fill-current text-base font-semibold">{asset}</text>
      </svg>
      <p className="text-xs text-ink-soft">{ru ? "Внутреннее кольцо показывает объём с меткой и без неё. Выберите категорию на внешнем кольце, чтобы увидеть связи." : "The inner ring shows labeled and unlabeled volume. Select an outer category to see its connections."}</p>
    </>}
    <table className="w-full text-left text-xs"><caption className="sr-only">{ru ? "Доли видимого объёма" : "Shares of visible volume"}</caption>
      <thead className="text-ink-soft"><tr>{[ru ? "Категория" : "Category", (ru ? "Сумма" : "Amount") + (asset ? ", " + asset : ""), ru ? "Доля" : "Share"].map(t => <th key={t} scope="col" className="px-1 py-1">{t}</th>)}</tr></thead>
      <tbody>{displayed.map(group => {
        const key = groupKey(group);
        return <tr key={key} className="border-t border-rule"><th scope="row" className="px-1 font-normal">
          <Button variant="quiet" size="sm" aria-pressed={current === group} onClick={() => setSelected(current === group ? undefined : key)}
            className="aria-pressed:bg-surface-2"><span aria-hidden="true" className="inline-block size-2 shrink-0 rounded-full" style={{ backgroundColor: colors[key] }} />
            <span className="min-w-0 text-left font-normal">{title(group)}</span></Button>
        </th><td className="px-1 [overflow-wrap:anywhere]">{asset === "USD" ? format(group.units, group.links.every(link => link.valuation?.estimate?.complete)) : asset && group.units !== undefined ? formatGraphUnits(group.units.toString(), asset, locale) : "—"}</td><td className="whitespace-nowrap px-1">{share(group.units)}</td></tr>;
      })}</tbody></table>
    {!displayed.length && <p role="status" className="text-xs">{ru ? "Для этого фильтра нет связей." : "No connections match this filter."}</p>}
    {current && <div className="space-y-1 rounded-md border border-rule p-2 text-xs">
      <p className="font-medium">{title(current)} · {ru ? "Связей" : "Connections"} · {current.links.length}</p>
      <ul className="max-h-56 overflow-y-auto">{current.links.map(({edge,peer,observations,valuation}) => <li key={edge.id}>
        <Button variant="quiet" size="sm" className="max-w-full"
          aria-label={(ru ? "Открыть переводы " : "Open transfers ") + peer.slice(2)} onClick={() => open(edge)}>
          <span translate="no" className="min-w-0 break-all text-left font-mono">{peer.slice(2)}</span></Button>
        <span className="ml-1">{asset === "USD" ? [edge.asset, connectionUsdLabel(valuation?.estimate, ru)].join(" · ") : format(graphVolumeUnits(edge))}</span>
        {observations.map(item => <p key={item.category} className="text-ink-soft">{categoryNames[item.category][lang]}
          {item.observedAt && Number.isFinite(Date.parse(item.observedAt)) && " · " + fmtDate(Date.parse(item.observedAt), lang) + " UTC"}</p>)}
      </li>)}</ul>
    </div>}
  </section>;
}
