"use client";

import { useEffect, useRef, useState } from "react";
import type { GraphDeskReport } from "@/components/RelationGraph";
import { Button } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { Field, Input, Textarea } from "@/components/ui/Field";
import { Switch } from "@/components/ui/Switch";
import { GRAPH_REPORT_LIMITS } from "@/core/cases/graph-report";
import type { Lang } from "@/lib/i18n";
import { BRAND } from "@/lib/site/config";

/*
 * The report assembly next to the canvas (wave G2, 05-app.md §д). The composition is part of the case document and is saved
 * with the version; «Скачать PDF» saves a version first when the draft has edits. The server draws the PDF from that version.
 */
export function GraphReportPanel({ lang, report }: { lang: Lang; report: GraphDeskReport }) {
  const ru = lang === "ru";
  const { value, edit, state } = report;
  const section = useRef<HTMLElement>(null);
  // A list switched off for «все узлы, кроме скрытых» stays at hand while the panel is open.
  const [kept, setKept] = useState<string[]>([]);
  const chosen = Array.isArray(value.nodes) ? value.nodes : kept;
  const count = value.nodes === "visible" ? report.visible : chosen.length;
  useEffect(() => { section.current?.focus({ preventScroll: true }); }, []);
  const change = (patch: Partial<GraphDeskReport["value"]>) => edit?.({ ...value, ...patch });

  return <section ref={section} tabIndex={-1} aria-label={ru ? "Сборка отчёта" : "Report assembly"} className="space-y-4 text-sm">
    <Field label={ru ? "Заголовок" : "Title"}>
      <Input name="graph-report-title" autoComplete="off" value={value.title} maxLength={GRAPH_REPORT_LIMITS.title} disabled={!edit}
        onChange={event => change({ title: event.target.value })} />
    </Field>
    <fieldset className="space-y-2" disabled={!edit}>
      <legend className="mb-2 font-bold">{ru ? "Узлы" : "Nodes"}</legend>
      <div className="flex gap-0.5 rounded-full bg-surface-2 p-1">
        <Button variant="quiet" size="sm" aria-pressed={value.nodes === "visible"} className="group min-w-0 flex-auto px-3! aria-pressed:bg-surface aria-pressed:shadow-card"
          onClick={() => {
            if (!Array.isArray(value.nodes)) return;
            setKept(value.nodes);
            change({ nodes: "visible" });
          }}><span className="min-w-0 truncate font-semibold text-ink-soft group-aria-pressed:text-ink">{ru ? "Все, кроме скрытых" : "All but hidden"} ({report.visible})</span></Button>
        <Button variant="quiet" size="sm" aria-pressed={Array.isArray(value.nodes)} disabled={!chosen.length} className="group min-w-0 flex-auto px-3! aria-pressed:bg-surface aria-pressed:shadow-card"
          onClick={() => { if (!Array.isArray(value.nodes)) change({ nodes: chosen }); }}>
          <span className="min-w-0 truncate font-semibold text-ink-soft group-aria-pressed:text-ink">{ru ? "Выбранные" : "Selected"} ({chosen.length})</span></Button>
      </div>
      <p className="text-xs text-ink-soft">{ru ? "Чтобы выбрать узлы, отметьте их на холсте: Shift+щелчок или «Рамка», затем «В отчёт». Узлы отчёта помечены на холсте ✓."
        : "To choose nodes, pick them on the canvas with Shift+click or “Frame”, then “To report”. Report nodes carry ✓ on the canvas."}</p>
      {count > GRAPH_REPORT_LIMITS.nodes && <p className="text-xs text-ink-soft">{ru
        ? `В PDF войдут ${GRAPH_REPORT_LIMITS.nodes} из ${count}: сначала проверенные адреса, затем узлы с наибольшим числом связей.`
        : `The PDF takes ${GRAPH_REPORT_LIMITS.nodes} of ${count}: checked addresses first, then the nodes with the most connections.`}</p>}
    </fieldset>
    <fieldset className="flex flex-col items-start" disabled={!edit}>
      <legend className="mb-1 font-bold">{ru ? "Включить" : "Include"}</legend>
      <Switch checked={value.transfers} disabled={!edit} onChange={on => change({ transfers: on })}>{ru ? "Таблица переводов" : "Transfer table"}</Switch>
      <Switch checked={value.notes} disabled={!edit} onChange={on => change({ notes: on })}>{ru ? "Заметки и гипотезы" : "Notes and hypotheses"}</Switch>
    </fieldset>
    <Field label={ru ? "Вывод автора" : "Author's conclusion"}
      hint={ru ? `В PDF подписан «Вывод автора». До ${GRAPH_REPORT_LIMITS.conclusion} знаков.` : `Signed “Author's conclusion” in the PDF. Up to ${GRAPH_REPORT_LIMITS.conclusion} characters.`}>
      <Textarea name="graph-report-conclusion" autoComplete="off" rows={4} value={value.conclusion} maxLength={GRAPH_REPORT_LIMITS.conclusion} disabled={!edit}
        onChange={event => change({ conclusion: event.target.value })} />
    </Field>
    <Disclosure summary={ru ? "Что попадёт в PDF" : "What goes into the PDF"}>
      <ul className="list-disc space-y-1 pl-5 text-ink-soft">
        <li>{ru ? "Номер кейса, версия и её SHA-256; состояние кейса, а у закрытого — решение по нему."
          : "The case number, the version and its SHA-256; the case status and, for a closed case, its decision."}</li>
        <li>{ru ? `Пометка на каждой странице: рабочий документ автора, не публичный отчёт ${BRAND.name.ru}.`
          : `A mark on every page: the author's working document, not a public ${BRAND.name.en} report.`}</li>
        <li>{ru ? "Вывод автора и схема по сохранённым координатам: группы, цвета, гипотезы." : "The author's conclusion and the scheme at saved coordinates: groups, colours, hypotheses."}</li>
        <li>{ru ? "Адреса: сеть, метка сервиса, уровень и балл публичной проверки на дату её сохранения."
          : "Addresses: network, service label, level and score of the public check as of the date it was saved."}</li>
        <li>{ru ? `Не больше ${GRAPH_REPORT_LIMITS.transfers} переводов и ${GRAPH_REPORT_LIMITS.notes} заметок; сверх этого — «показано N из M».`
          : `At most ${GRAPH_REPORT_LIMITS.transfers} transfers and ${GRAPH_REPORT_LIMITS.notes} notes; past that, “showing N of M”.`}</li>
      </ul>
    </Disclosure>
    <Disclosure summary={ru ? "Чего в PDF нет" : "What the PDF leaves out"}>
      <ul className="list-disc space-y-1 pl-5 text-ink-soft">
        <li>{ru ? "Совпадений с личными списками." : "Personal list matches."}</li>
        <li>{ru ? "Общего балла графа: отчёт ничего не пересчитывает." : "A score of the graph: the report recomputes nothing."}</li>
        <li>{ru ? "Публичной ссылки: файл получает только владелец." : "A public link: only the owner gets the file."}</li>
        <li>{ru ? "Несохранённых правок." : "Unsaved edits."}</li>
      </ul>
    </Disclosure>
    {/* «Собрать отчёт» mode (05-app.md, г): «Скачать PDF» is the main button of the desk, «Сохранить состав» and «Закрыть» follow. */}
    <div className="space-y-2">
      <Button variant="primary" fullWidth disabled={state.busy || state.downloading} loading={state.downloading}
        loadingLabel={ru ? "Готовим PDF…" : "Preparing PDF…"} onClick={report.download}>{ru ? "Скачать PDF" : "Download PDF"}</Button>
      <p className="text-center text-xs text-ink-soft">{ru
        ? "PDF строится из сохранённой версии. Если есть несохранённые правки, сначала сохранится новая версия кейса — с составом отчёта."
        : "The PDF is built from a saved version. With unsaved edits, a new case version is saved first, with the report composition."}</p>
    </div>
    <div className="flex flex-wrap gap-2">
      {report.save && <Button size="sm" className="flex-1" disabled={!state.dirty || state.busy || state.downloading} loading={state.busy && !state.downloading}
        loadingLabel={ru ? "Сохраняем…" : "Saving…"} onClick={report.save}>{ru ? "Сохранить состав" : "Save composition"}</Button>}
      <Button variant="quiet" size="sm" onClick={() => report.toggle(false)}>{ru ? "Закрыть" : "Close"}</Button>
    </div>
    <p aria-live="polite" className="text-xs text-ink-soft">{state.message}</p>
  </section>;
}
