"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { Disclosure } from "@/components/ui/Disclosure";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { COVERAGE_LABELS, marketLines } from "@/core/kinds/market";
import { SEVERITY_LABELS } from "@/core/signals/model";
import { taskPath } from "@/core/tasks/model";
import { ownerJson } from "@/lib/api/client";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { headingDate, marketError, minuteText, type ItemView } from "../view";
import { CheckLines } from "./BatchScreen";

/**
 * «Ситуация» (05-app.md, «Рынок»): one line of an uploaded file, with the primary action «Открыть задачу» in «Входящие». The
 * facts are the signal's, the same words as in the task; the values against the thresholds and the completeness of the data
 * sit in Disclosure. The sums of the line and of the file are compared on every read (market test 17).
 */
export function ItemScreen({ batch, item, token, lang }: { batch: string; item: number; token: string; lang: Lang }) {
  const ru = lang === "ru";
  const [view, setView] = useState<ItemView | null>();
  const [error, setError] = useState("");
  const load = useCallback(() => ownerJson<ItemView>(`/api/market?batch=${batch}&item=${item}`, token).then(setView,
    reason => { setView(null); setError(reason instanceof Error ? reason.message : "unavailable"); }), [batch, item, token]);
  useEffect(() => { void load(); }, [load]);
  const back = { href: href(`/market?batch=${batch}`, lang), label: ru ? "Загрузка" : "Upload" };
  if (!view) return <>
    <PageHeader title={ru ? "Ситуация" : "Situation"} back={back} />
    <div aria-live="polite">
      {view === undefined ? <p className="text-ink-soft">{ru ? "Загружаем строку…" : "Loading the line…"}</p>
        : <Notice kind="error" action={error === "not_found" ? undefined : <Button size="sm" onClick={() => { setView(undefined); setError(""); void load(); }}>
          {ru ? "Повторить" : "Retry"}</Button>}>{marketError(error, ru)}</Notice>}
    </div>
  </>;
  const { signal, check, task } = view;
  const lineMatches = check.line.computed === check.line.stored;
  const symbol = signal?.subjects[0].split(":")[2];
  return <>
    <PageHeader back={back} kicker={ru ? `Строка ${view.line} файла` : `Line ${view.line} of the file`}
      title={signal ? `${symbol} · ${headingDate(minuteText(signal.occurredAt))}\u00a0UTC` : (ru ? "Ситуация" : "Situation")}
      purpose={ru ? "Значения одной ситуации так, как их записал файл. Разбирают её в задаче «Входящих»: одна задача на пару и день."
        : "The values of one situation as the file wrote them. It is triaged in its inbox task: one task per pair and day."}
      action={task ? <ButtonLink variant="primary" href={href(taskPath(task), lang)}>{ru ? "Открыть задачу" : "Open the task"}</ButtonLink> : undefined} />
    <div className="space-y-6">
      {!check.matches && <Notice kind="error" title={ru ? "Сумма не совпала" : "The sum does not match"}>
        <p>{ru ? "Строка или файл в базе больше не те, что были загружены. Значения не показаны: им нельзя доверять. Запись об этом — в «Журнале»."
          : "The line or the file in the database is not the one that was uploaded. The values are not shown: they cannot be trusted. The journal has a row about it."}</p>
        <div className="mt-2 space-y-2">
          <p className="text-sm font-medium">{ru ? "Файл" : "File"}</p>
          <CheckLines check={check} lang={lang} />
          <p className="text-sm font-medium">{ru ? "Строка" : "Line"} {view.line}</p>
          <ul className="space-y-1 text-sm">
            <li><span className="text-ink-soft">{ru ? "При загрузке: " : "At the upload: "}</span><span className="break-all font-mono" translate="no">{check.line.stored}</span></li>
            <li><span className="text-ink-soft">{ru ? "Сейчас: " : "Now: "}</span><span className="break-all font-mono" translate="no">{check.line.computed}</span></li>
          </ul>
        </div>
      </Notice>}
      {signal && <section aria-labelledby="market-facts" className="space-y-3 rounded-md border border-rule bg-surface p-4 sm:p-5">
        <h2 id="market-facts" className="type-h3 flex flex-wrap items-center gap-2">{ru ? "Ситуация" : "Situation"}
          <Badge tone={signal.severity === "high" ? "danger" : signal.severity === "medium" ? "warn" : "neutral"}>{SEVERITY_LABELS[signal.severity][lang]}</Badge>
          {signal.dataKind === "synthetic" && <Badge tone="unknown">{ru ? "Выдуманные данные" : "Invented data"}</Badge>}</h2>
        <ul className="space-y-1">
          {marketLines(signal, lang).map((line, index) => <li key={index} className="break-words">{line}</li>)}
        </ul>
        {!task && <p className="text-sm text-ink-soft">{ru ? "Задача этой ситуации не найдена среди ваших." : "The task of this situation is not among yours."}</p>}
      </section>}
      {signal && <Disclosure tone="panel" summary={ru ? "Значения против порогов" : "Values against the thresholds"}>
        <p className="mb-3 text-sm text-ink-soft">{ru ? "Превышение — измеренное значение, делённое на порог правила: ×2 значит вдвое выше порога. Минут — сколько минут ситуации правило срабатывало."
          : "Excess is the measured value divided by the rule's threshold: ×2 means twice the threshold. Minutes: how many minutes of the situation the rule fired."}</p>
        <DataTable caption={ru ? "Правила ситуации" : "Rules of the situation"} rowKey={rule => rule.code} empty={null}
          rows={signal.facts.rules.map(rule => ({ ...rule, version: [signal.rule, ...signal.coRules].find(entry => entry.code === rule.code)?.version ?? "—" }))}
          columns={[
            { key: "code", header: ru ? "Правило" : "Rule", primary: true, mono: true, render: rule => <span translate="no">{rule.code}</span> },
            { key: "version", header: ru ? "Версия" : "Version", mono: true, render: rule => <span translate="no">{rule.version}</span> },
            { key: "minutes", header: ru ? "Минут" : "Minutes", align: "right", render: rule => <span className="tabular-nums">{rule.minutes}</span> },
            { key: "excess", header: ru ? "Превышение порога" : "Excess over the threshold", align: "right", mono: true,
              render: rule => <span className="tabular-nums">×{rule.excess}</span> },
          ]} />
      </Disclosure>}
      {signal && <Disclosure tone="panel" summary={ru ? "Полнота данных" : "Completeness of the data"}>
        <div className="space-y-2 text-sm">
          {signal.coverage.state === "complete" ? <p>{ru ? "Данные полные: у ситуации нет отметок о пропусках и задержках." : "Complete data: the situation has no marks of gaps or delays."}</p>
            : <>
              <p>{ru ? "Данные неполные. Поэтому ситуация не может быть сильным сигналом:" : "Incomplete data. So the situation cannot be a strong signal:"}</p>
              <ul className="list-disc space-y-1 pl-5">{signal.coverage.notes.map(note => <li key={note}>{COVERAGE_LABELS[note][lang]}</li>)}</ul>
            </>}
          <p className="break-words text-ink-soft">{ru ? "SHA-256 строки: " : "SHA-256 of the line: "}<span className="break-all font-mono" translate="no">{check.line.computed}</span>
            {" · "}{lineMatches ? (ru ? "совпадает с записанной при загрузке" : "matches the one recorded at the upload") : (ru ? "не совпала" : "does not match")}</p>
          <p className="text-ink-soft">{ru ? `Получен ${fmtDateTime(view.receivedAt, lang)}` : `Received ${fmtDateTime(view.receivedAt, lang)}`}&nbsp;UTC</p>
        </div>
      </Disclosure>}
    </div>
  </>;
}
