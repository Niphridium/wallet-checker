"use client";

import { useState } from "react";
import type { CaseView } from "@/lib/cases/model";
import { changeGroups, compareCaseVersions, type ChangeGroup, type VersionChange } from "@/lib/cases/version-changes";
import type { Lang } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { Input, Select, Field } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";

const names = {
  entity: { en: "Entity nodes", ru: "Лица и организации" },
  annotation: { en: "Graph annotations", ru: "Аннотации графа" },
  caseText: { en: "Case title and notes", ru: "Название и заметки кейса" },
  connectionColor: { en: "Connection colors", ru: "Цвета связей" },
  nodeMark: { en: "Node groups and colours", ru: "Группы и цвета узлов" },
  graphReport: { en: "Graph report composition", ru: "Состав отчёта графа" },
  riskProfile: { en: "Risk profile", ru: "Профиль риска" },
  address: { en: "Addresses", ru: "Адреса" }, transfer: { en: "Transfers", ru: "Переводы" },
  path: { en: "Paths", ru: "Пути" }, evidence: { en: "Attached checks", ru: "Приложенные проверки" },
};

export function CaseVersionChanges({ current, opened, lang, base, load }: {
  current: CaseView; opened: CaseView; lang: Lang; base: string; load: (version: number) => Promise<CaseView>;
}) {
  const ru = lang === "ru";
  const last = current.version;
  const [to, setTo] = useState(String(Math.max(2, opened.version)));
  const [from, setFrom] = useState(String(Math.max(1, opened.version - 1)));
  const [changes, setChanges] = useState<VersionChange[]>();
  const [group, setGroup] = useState<ChangeGroup | "all">("all");
  const [limit, setLimit] = useState(12);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const valid = Number.isInteger(+from) && Number.isInteger(+to) && +from >= 1 && +from < +to && +to <= last;
  const visible = changes?.filter(row => group === "all" || row.group === group) ?? [];

  async function run() {
    if (!valid || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const read = (v: number) => v === opened.version ? opened : v === current.version ? current : load(v);
      const [a, b] = await Promise.all([read(+from), read(+to)]);
      setChanges(compareCaseVersions(a.document, b.document, lang));
      setGroup("all");
      setLimit(12);
    } catch { setFailed(true); setChanges(undefined); }
    finally { setBusy(false); }
  }

  return <details id="case-version-changes" className="scroll-mt-24 rounded-md border border-rule bg-surface px-4 open:pb-4">
    <summary className="min-h-11 cursor-pointer py-3 font-semibold">{ru ? "Сравнение сохранённых версий" : "Compare saved versions"}</summary>
    <form className="mt-1 flex flex-wrap items-end gap-3 text-sm" onSubmit={e => { e.preventDefault(); void run(); }}>
      {([["from", from, setFrom], ["to", to, setTo]] as const).map(([key, value, setter]) => <Field key={key} required
        label={key === "from" ? (ru ? "Было · версия" : "Before · version") : (ru ? "Стало · версия" : "After · version")}>
        <Input className="w-28" type="number" min={key === "from" ? 1 : 2} max={key === "from" ? last - 1 : last}
          value={value} disabled={busy} onChange={e => { setter(e.target.value); setChanges(undefined); setFailed(false); }} />
      </Field>)}
      <Button type="submit" size="sm" disabled={busy || !valid}>{busy ? (ru ? "Сравниваем…" : "Comparing…") : (ru ? "Сравнить" : "Compare")}</Button>
    </form>
    {!valid && <p className="mt-2 text-sm" role="status">{ru ? `Укажите две версии от 1 до ${last}, начиная с более ранней.` : `Enter two versions from 1 to ${last}, earlier first.`}</p>}
    {failed && <div className="mt-3"><Notice kind="error" live>{ru ? "Не удалось загрузить версии. Попробуйте ещё раз." : "Could not load the versions. Try again."}</Notice></div>}
    {changes && <div className="mt-4 space-y-3 text-sm">
      <p role="status">{changes.length ? (ru ? `Изменений в сравнении · ${changes.length}` : `Changes found · ${changes.length}`)
        : (ru ? "В сравниваемых данных изменений нет." : "No changes in the compared data.")}</p>
      {changes.length > 0 && <label className="flex items-center gap-2">{ru ? "Показать" : "Show"}
        <Select value={group} onChange={e => { setGroup(e.target.value as typeof group); setLimit(12); }}>
          <option value="all">{ru ? "Все изменения" : "All changes"}</option>
          {changeGroups.map(kind => <option key={kind} value={kind}>{names[kind][lang]} ({changes.filter(row => row.group === kind).length})</option>)}
        </Select></label>}
      {changes.length > 0 && !visible.length && <p>{ru ? "В этой группе изменений нет." : "No changes in this group."}</p>}
      <ul className="divide-y divide-rule">
        {visible.slice(0, limit).map(row => <li key={row.key} className="space-y-2 py-3">
          <p className="text-ink-soft">{names[row.group][lang]} · {row.before && row.after ? (ru ? "Изменено" : "Changed")
            : row.after ? (ru ? "Добавлено в версию" : "Added to version") : (ru ? "Убрано из версии" : "Removed from version")}</p>
          <p className="break-all font-mono">{(row.after ?? row.before)?.title}</p>
          <div className="flex flex-wrap gap-3">{([row.before, row.after] as const).map((side, i) => side && <div key={i} className="min-w-0 grow basis-64 rounded-md border border-rule p-2">
            <a href={base + "?version=" + (i ? to : from) + side.link} target="_blank" rel="noopener noreferrer" className="link inline-flex min-h-11 items-center">
              {ru ? "Открыть версию" : "Open version"} {i ? to : from} ↗
            </a>
            <p className="mt-1 whitespace-pre-line break-all text-xs">{side.detail}</p>
          </div>)}</div>
        </li>)}
      </ul>
      {visible.length > limit && <Button size="sm" onClick={() => setLimit(limit + 12)}>{ru ? "Показать ещё" : "Show more"}</Button>}
    </div>}
  </details>;
}
