import type { CaseMergeChoices, CaseMergeConflict } from "@/lib/cases/merge-draft";
import { caseGraphView, viewConflictValue } from "@/lib/cases/graph-view";

import { describeRiskParameters } from "@/lib/cases/risk-preview";
import type { CaseNodeGroup } from "@/lib/cases/model";
import { NODE_MARK_NAMES, type NodeMark } from "@/lib/ui/palette";
import type { CaseGraphReport } from "@/core/cases/graph-report";
import { Button } from "@/components/ui/Button";

const fieldNames = {
  title: ["Название", "Title"], notes: ["Заметки кейса", "Case notes"], address: ["Адрес и отчёт", "Address and report"],
  order: ["Порядок адресов", "Address order"], missingNode: ["Узел отсутствует в объединённом графе", "Node is missing from the merged graph"],
  position: ["Положение узла", "Node position"], label: ["Метка узла", "Node label"], note: ["Заметка узла", "Node note"],
  pinned: ["Закрепление узла", "Pinned node"], hidden: ["Видимость узла", "Node visibility"],
  annotation: ["Аннотация", "Annotation"], annotationText: ["Текст аннотации", "Annotation text"],
  annotationPosition: ["Положение аннотации", "Annotation position"],
  riskProfile: ["Профиль риска кейса", "Case risk profile"],
  missingConnection: ["Связь отсутствует в объединённом графе", "Connection is missing from the merged graph"],
  connectionColor: ["Цвет связи", "Connection color"],
  group: ["Группа узлов", "Node group"], nodeColor: ["Цвет узла", "Node colour"],
  graphView: ["Сохранённый вид графа", "Saved graph view"],
  graphReport: ["Состав отчёта графа", "Graph report composition"],
};

function formatValue(conflict: CaseMergeConflict, value: CaseMergeConflict["local"], ru: boolean) {
  if (conflict.field === "riskProfile") return typeof value === "string" ? describeRiskParameters(JSON.parse(value), ru)
    : ru ? "По умолчанию" : "Default";
  if (conflict.field === "graphView" && typeof value === "string") return viewConflictValue(caseGraphView.nullable().parse(JSON.parse(value)), ru);
  if (typeof value === "boolean") {
    if (conflict.field === "hidden") return value ? (ru ? "Скрыт" : "Hidden") : (ru ? "Виден" : "Visible");
    return value ? (ru ? "Закреплён" : "Pinned") : (ru ? "Свободный" : "Unpinned");
  }
  if (conflict.field === "address" && !value) return ru ? "Адрес убран" : "Address removed";
  if (conflict.field === "annotation" && !value) return ru ? "Аннотация удалена" : "Annotation removed";
  if (conflict.field === "group") {
    if (typeof value !== "string") return ru ? "Группа удалена" : "Group removed";
    const group: CaseNodeGroup = JSON.parse(value);
    return [group.name, NODE_MARK_NAMES[group.color][ru ? "ru" : "en"], (ru ? "Узлов " : "Nodes ") + group.members.length,
      group.collapsed && (ru ? "Свёрнута" : "Collapsed")].filter(Boolean).join(" · ");
  }
  if (conflict.field === "graphReport") {
    if (typeof value !== "string") return ru ? "Состав по умолчанию" : "Default composition";
    const report: CaseGraphReport = JSON.parse(value);
    return [report.title || "—", report.nodes === "visible" ? (ru ? "Все узлы, кроме скрытых" : "All nodes except hidden ones") : (ru ? "Выбрано узлов " : "Chosen nodes ") + report.nodes.length,
      report.notes && (ru ? "Заметки" : "Notes"), report.transfers && (ru ? "Переводы" : "Transfers"),
      report.conclusion && (ru ? "Вывод: " : "Conclusion: ") + report.conclusion.slice(0, 160)].filter(Boolean).join(" · ");
  }
  if (conflict.field === "nodeColor") return typeof value === "string" && value in NODE_MARK_NAMES
    ? NODE_MARK_NAMES[value as NodeMark][ru ? "ru" : "en"] : ru ? "Без цвета" : "No colour";
  return value || "—";
}

export function CaseDraftComparison({ ru, base, version, conflicts, choices, exceedsLimit, onChoose, onApply, onCancel }: {
  ru: boolean; base: number; version: number; conflicts: CaseMergeConflict[]; choices: CaseMergeChoices;
  exceedsLimit: boolean; onChoose: (id: string, value: "local" | "saved" | undefined) => void; onApply: () => void; onCancel: () => void;
}) {
  const pending = conflicts.some(({ id }) => !choices[id]);
  return <section id="case-draft-comparison" tabIndex={-1} className="rounded-md bg-surface scroll-mt-20 space-y-3 border border-warn p-4" aria-labelledby="case-merge-title">
    <h3 id="case-merge-title" className="font-semibold">{ru ? "Совместить правки кейса" : "Merge case edits"}</h3>
    <p className="text-sm text-ink-soft">{ru ? `Черновик версии ${base} и сохранённая версия ${version}. Независимые изменения объединятся. Результат откроется как черновик.`
      : `Draft from version ${base} and saved version ${version}. Independent changes will be combined. The result opens as a draft.`}</p>
    {conflicts.length === 0 && <p className="text-sm">{ru ? "Конфликтующих полей нет." : "There are no conflicting fields."}</p>}
    {conflicts.map(conflict => <fieldset key={conflict.id} className="rounded-md border border-rule p-3">
      <legend className="max-w-full break-all px-1 text-sm font-medium">{fieldNames[conflict.field][ru ? 0 : 1]}
        {conflict.subject && ` · ${conflict.field.startsWith("annotation") ? conflict.subject.slice(0, 8) : conflict.subject.replace(/^[ae]:/, "")}`}</legend>
      {conflict.field === "missingNode" || conflict.field === "missingConnection" ? <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="accent-brand" checked={choices[conflict.id] === "saved"}
          onChange={event => onChoose(conflict.id, event.target.checked ? "saved" : undefined)} />
        {conflict.field === "missingConnection" ? (ru ? "Продолжить без цвета этой связи" : "Continue without this connection color")
          : (ru ? "Продолжить без правок этого узла" : "Continue without edits to this node")}
      </label> : <div className="grid gap-2 sm:grid-cols-2">
        {(["local", "saved"] as const).map(option => <label key={option} className="flex min-w-0 cursor-pointer items-start gap-2 rounded-md border border-rule p-2.5 text-sm has-checked:border-brand">
          <input type="radio" name={`case-merge-${conflict.id}`} className="mt-1 accent-brand" checked={choices[conflict.id] === option}
            onChange={() => onChoose(conflict.id, option)} />
          <span className="min-w-0">
            <span className="block font-medium">{option === "local" ? (ru ? "Из моего черновика" : "From my draft") : (ru ? "Из сохранённой версии" : "From the saved version")}</span>
            <span className="block max-h-44 overflow-auto whitespace-pre-wrap break-words text-ink-soft">{formatValue(conflict, conflict[option], ru)}</span>
          </span>
        </label>)}
      </div>}
    </fieldset>)}
    {exceedsLimit && !pending && <p role="alert" className="text-sm text-warn-text">{ru ? "После объединения превышен лимит кейса. Попробуйте выбрать другой вариант или скачайте исходный черновик." : "The merged draft exceeds a case limit. Try another choice or download the original draft."}</p>}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={pending || exceedsLimit}
        onClick={onApply}>{ru ? "Перенести в черновик" : "Move into draft"}</Button>
      <Button size="sm" onClick={onCancel}>{ru ? "Вернуться к графу" : "Back to graph"}</Button>
    </div>
  </section>;
}
