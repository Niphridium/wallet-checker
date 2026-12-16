"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { Disclosure } from "@/components/ui/Disclosure";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { SEVERITY_LABELS } from "@/core/signals/model";
import { ownerJson } from "@/lib/api/client";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { headingDate, marketError, minuteText, spanText, type BatchCheck, type BatchView } from "../view";
import { DataBadge } from "./Market";

/** Facts as a list of terms and values; on a phone each value sits under its term. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="grid gap-x-6 gap-y-2 rounded-md border border-rule bg-surface p-4 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] sm:p-5">
    {rows.map(([term, value]) => <div key={term} className="contents">
      <dt className="text-sm text-ink-soft">{term}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>)}
  </dl>;
}

/** The sums of a file: now, at the upload and in the journal. */
export function CheckLines({ check, lang }: { check: BatchCheck; lang: Lang }) {
  const ru = lang === "ru";
  return <ul className="space-y-1 text-sm">
    {[[ru ? "При загрузке" : "At the upload", check.stored], [ru ? "Сейчас" : "Now", check.computed], [ru ? "В журнале" : "In the journal", check.journal ?? "—"]]
      .map(([term, value]) => <li key={term}><span className="text-ink-soft">{term}: </span><span className="break-all font-mono" translate="no">{value}</span></li>)}
  </ul>;
}

/** «Партия» (05-app.md, «Рынок»): one uploaded file, its facts and its situation lines, each with «Открыть». */
export function BatchScreen({ batch, token, lang }: { batch: string; token: string; lang: Lang }) {
  const ru = lang === "ru";
  const [view, setView] = useState<BatchView | null>();
  const [error, setError] = useState("");
  const load = useCallback(() => ownerJson<BatchView>(`/api/market?batch=${batch}`, token).then(setView,
    reason => { setView(null); setError(reason instanceof Error ? reason.message : "unavailable"); }), [batch, token]);
  useEffect(() => { void load(); }, [load]);
  const back = { href: href("/market", lang), label: ru ? "Загрузки" : "Uploads" };
  if (!view) return <>
    <PageHeader title={ru ? "Загрузка" : "Upload"} back={back} />
    <div aria-live="polite">
      {view === undefined ? <p className="text-ink-soft">{ru ? "Загружаем файл…" : "Loading the file…"}</p>
        : <Notice kind="error" action={error === "not_found" ? undefined : <Button size="sm" onClick={() => { setView(undefined); setError(""); void load(); }}>
          {ru ? "Повторить" : "Retry"}</Button>}>{marketError(error, ru)}</Notice>}
    </div>
  </>;
  const { batch: row, check, header, situations } = view;
  const { notSelected, pairs } = row.counts;
  return <>
    <PageHeader back={back} kicker={ru ? "Загрузка" : "Upload"} title={`${row.venue} · ${headingDate(minuteText(row.observedFrom).slice(0, 10))} – ${headingDate(minuteText(row.observedUntil).slice(0, 10))}`}
      purpose={ru ? "Ситуации одного файла: каждая строка стала сигналом во «Входящих». Откройте строку, чтобы увидеть её значения и задачу."
        : "The situations of one file: every line became a signal in the inbox. Open a line to see its values and its task."} />
    <div className="space-y-6">
      {!check.matches && <Notice kind="error" title={ru ? "Сумма файла не совпала" : "The file's sum does not match"}>
        <p>{ru ? "Текст файла в базе больше не тот, что был загружен. Строки не показаны: им нельзя доверять. Запись об этом — в «Журнале»."
          : "The file's text in the database is not the one that was uploaded. The lines are not shown: they cannot be trusted. The journal has a row about it."}</p>
        <div className="mt-2"><CheckLines check={check} lang={lang} /></div>
      </Notice>}
      <Facts rows={[
        [ru ? "Получен" : "Received", `${fmtDateTime(row.receivedAt, lang, true)}\u00a0UTC`],
        [ru ? "Площадка" : "Venue", <span key="venue" className="inline-flex flex-wrap items-center gap-2"><span className="font-mono" translate="no">{row.venue}</span>
          <DataBadge kind={row.dataKind} lang={lang} /></span>],
        [ru ? "Период, UTC" : "Period, UTC", `${minuteText(row.observedFrom)} – ${minuteText(row.observedUntil)}`],
        [ru ? "Ситуаций" : "Situations", ru ? `${row.items} в файле из ${row.counts.situations} за период` : `${row.items} in the file of ${row.counts.situations} in the period`],
        [ru ? "Сумма файла" : "File sum", check.matches ? (ru ? "совпадает с записанной при загрузке и в журнале" : "matches the one recorded at the upload and in the journal")
          : (ru ? "не совпала" : "does not match")],
      ]} />
      {check.matches && <section aria-labelledby="market-lines" className="space-y-3">
        <h2 id="market-lines" className="type-h3">{ru ? "Ситуации файла" : "Situations of the file"}</h2>
        <DataTable caption={ru ? "Ситуации файла по порядку строк" : "Situations of the file in line order"} rows={situations} rowKey={item => String(item.line)}
          empty={<EmptyState title={ru ? "Ситуаций нет" : "No situations"} text={ru ? "В этом файле только заголовок: за период ничего не отобрано." : "This file holds only its header: nothing was selected in the period."} />}
          columns={[
            { key: "line", header: ru ? "Строка" : "Line", align: "right", render: item => <span className="tabular-nums">{item.line}</span> },
            { key: "pair", header: ru ? "Пара" : "Pair", primary: true, render: item => <span className="font-mono" translate="no">{item.symbol}</span> },
            { key: "time", header: ru ? "Время, UTC" : "Time, UTC", render: item => `${spanText(item.start, item.end)} · ${item.minutes}\u00a0${ru ? "мин" : "min"}` },
            { key: "severity", header: ru ? "Сила" : "Strength", render: item => <Badge tone={item.promote.severity === "high" ? "danger" : item.promote.severity === "medium" ? "warn" : "neutral"}>
              {SEVERITY_LABELS[item.promote.severity][lang]}</Badge> },
            { key: "rules", header: ru ? "Правила" : "Rules", mono: true, render: item => <span translate="no">{item.rules.join(", ")}</span> },
            { key: "coverage", header: ru ? "Данные" : "Data", render: item => item.coverage.state === "complete" ? (ru ? "полные" : "complete") : (ru ? "неполные" : "incomplete") },
            { key: "open", header: ru ? "Действие" : "Action", render: item => <ButtonLink size="sm" href={href(`/market?batch=${row.id}&item=${item.line}`, lang)}
              aria-label={`${ru ? "Открыть строку" : "Open line"} ${item.line}: ${item.symbol}`}>{ru ? "Открыть" : "Open"}</ButtonLink> },
          ]} />
      </section>}
      <Disclosure tone="panel" summary={ru ? "Сумма файла, формат, отбор" : "File sum, format, selection"}>
        <div className="space-y-4 text-sm">
          <div className="space-y-1">
            <p className="font-medium">SHA-256</p>
            <CheckLines check={check} lang={lang} />
          </div>
          <p><span className="text-ink-soft">{ru ? "Формат: " : "Format: "}</span><span className="font-mono" translate="no">{row.contract}</span>
            {header && <> · <span className="text-ink-soft">{ru ? "движок: " : "engine: "}</span><span className="font-mono" translate="no">{header.engine.name} {header.engine.version}</span>
              {header.engine.state === "none" && (ru ? " — не запускался, набор выдуман" : " — did not run, the set is invented")}
              {" · "}<span className="text-ink-soft">{ru ? "выгружен " : "exported "}</span>{minuteText(header.exportedAt)}&nbsp;UTC</>}</p>
          {header && <p>{ru
            ? `Отбор, версия ${header.selection.version}: до ${header.selection.ranked} ситуаций по рангу (сильных не больше ${header.selection.rankedHigh}, остальных не больше ${header.selection.rankedLowMedium}) и до ${header.selection.sample} случайных слабых; только завершённые не меньше чем за ${header.selection.settleMinutes} минут до конца периода.`
            : `Selection, version ${header.selection.version}: up to ${header.selection.ranked} situations by rank (at most ${header.selection.rankedHigh} strong, at most ${header.selection.rankedLowMedium} others) and up to ${header.selection.sample} random weak ones; only those settled at least ${header.selection.settleMinutes} minutes before the end of the period.`}</p>}
          <p>{ru ? `Не попали в файл: слабых ${notSelected.low}, ниже отсечки ${notSelected.below_cut}, не завершились ${notSelected.open_not_settled}.`
            : `Not in the file: ${notSelected.low} weak, ${notSelected.below_cut} below the cut, ${notSelected.open_not_settled} not settled.`}</p>
          {pairs.length > 0 && <ul className="space-y-1">
            {pairs.map(pair => <li key={pair.symbol}><span className="font-mono" translate="no">{pair.symbol}</span>: {ru
              ? `сильных ${pair.high}, средних ${pair.medium}, слабых ${pair.low}` : `${pair.high} strong, ${pair.medium} medium, ${pair.low} weak`}</li>)}
          </ul>}
          {header && <p><span className="text-ink-soft">{ru ? "Правила файла: " : "Rules of the file: "}</span>
            <span className="font-mono" translate="no">{header.rules.map(rule => `${rule.code} ${rule.version}`).join(", ")}</span></p>}
          {header && <p><span className="text-ink-soft">{ru ? "Пропуски сбора: " : "Collection gaps: "}</span>
            {header.gaps.length ? header.gaps.map(gap => spanText(gap.from, gap.to)).join("; ") + "\u00a0UTC" : (ru ? "нет" : "none")}</p>}
        </div>
      </Disclosure>
    </div>
  </>;
}
