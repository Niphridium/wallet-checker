"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { CONCLUSION_CITATION_LIMIT, CONCLUSION_LIMIT, type CaseConclusionInput } from "@/lib/cases/conclusion";
import { caseEvidenceItems, caseEvidencePath, type CaseEvidenceItem } from "@/lib/cases/evidence";
import type { CaseView } from "@/lib/cases/model";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";

type Props = {
  view: CaseView;
  lang: Lang;
  readOnly: boolean;
  busy: boolean;
  dirty: boolean;
  save: (input: CaseConclusionInput) => Promise<CaseView>;
  refresh: () => Promise<void>;
};

const button = "rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand disabled:opacity-50";
const evidenceLink = "text-brand underline underline-offset-2";
const identity = (item: CaseEvidenceItem) => `${item.type}:${item.id}`;
const kindNames = {
  attached_check: { ru: "Прикреплённая проверка", en: "Attached check" },
  deep_check: { ru: "Глубокая проверка", en: "Deep check" },
  path_saved: { ru: "Сохранённый путь", en: "Saved path" },
};

export function CaseConclusion({ view, lang, readOnly, busy, dirty, save, refresh }: Props) {
  const ru = lang === "ru";
  const conclusion = view.document.conclusion;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const pending = useRef<{ id: string; key: string } | undefined>(undefined);
  const items = useMemo(() => caseEvidenceItems(view.document), [view.document]);
  const references = items.filter(item => selected.includes(identity(item))).map(item => item.reference);
  const missing = references.length !== selected.length;

  function edit() {
    setEditing(true);
    setText(conclusion?.text ?? "");
    setSelected(conclusion?.citations.map(identity) ?? []);
    setError("");
    setMessage("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (readOnly || busy || dirty || stale || missing || !text.trim() || !references.length) return;
    const body = { text: text.trim(), references, baseVersion: view.version };
    const key = JSON.stringify(body);
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
    setError("");
    setMessage("");
    try {
      const saved = await save({ ...body, id: pending.current.id });
      setEditing(false);
      pending.current = undefined;
      setMessage(ru ? `Вывод сохранён в версии ${saved.version}.` : `Conclusion saved in version ${saved.version}.`);
    } catch (failure) {
      const code = failure instanceof Error && failure.message;
      if (code === "conflict") {
        setStale(true);
        setError(ru ? "Кейс обновился в другой вкладке. Загрузите последнюю версию перед сохранением." : "The case changed in another tab. Load the latest version before saving.");
      } else if (code === "case_size") {
        setError(ru ? "Достигнут лимит объёма кейса." : "The case storage limit has been reached.");
      } else {
        setError(ru ? "Сохранение не подтверждено. Можно повторить." : "The save could not be confirmed. You can retry.");
      }
    }
  }

  async function reload() {
    try {
      await refresh();
      setStale(false);
      setError("");
      setMessage(ru ? "Последняя версия загружена. Сверьте текст и доказательства." : "Latest version loaded. Review the text and supporting evidence.");
    } catch {
      setError(ru ? "Не удалось загрузить последнюю версию." : "Could not load the latest version.");
    }
  }

  return <section id="case-conclusion" aria-labelledby="case-conclusion-title" className="glass min-w-0 scroll-mt-24 space-y-4 rounded-xl p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id="case-conclusion-title" className="text-lg font-semibold">{ru ? "Вывод аналитика" : "Analyst conclusion"}</h3>
      {!readOnly && !editing && items.length > 0 && <button type="button" className={button} onClick={edit} disabled={busy}>
        {conclusion ? (ru ? "Редактировать вывод" : "Edit conclusion") : (ru ? "Добавить вывод" : "Add conclusion")}
      </button>}
    </div>
    {conclusion ? <div className="space-y-2 text-sm">
      <p className="text-ink-soft">
        {ru ? `Записан в версии ${conclusion.savedInVersion}` : `Recorded in version ${conclusion.savedInVersion}`} · {fmtDateTime(conclusion.savedAt, lang, true)} UTC
      </p>
      <p className="whitespace-pre-wrap break-words">{conclusion.text}</p>
      <ul aria-label={ru ? "Доказательства вывода" : "Supporting evidence"} className="flex flex-wrap gap-x-4 gap-y-2">
        {conclusion.citations.map(item => <li key={item.reference}>
          <a className={evidenceLink} href={href(caseEvidencePath(view.item.id, conclusion.evidenceVersion, item.reference), lang)}>
            {item.reference} · {ru ? `версия ${conclusion.evidenceVersion}` : `version ${conclusion.evidenceVersion}`} · {item.chain === "tron" ? "TRON" : "BTC"}
          </a>
        </li>)}
      </ul>
    </div> : <p className="text-sm text-ink-soft">{ru ? "В этой версии вывода нет." : "There is no conclusion in this version."}</p>}
    {!readOnly && items.length === 0 && <p className="text-sm text-ink-soft">{ru
      ? "Для нового вывода прикрепите проверку или сохраните путь."
      : "Attach a check or save a path to record a new conclusion."}</p>}
    {!readOnly && editing && <form className="space-y-3 border-t border-rule pt-3" onSubmit={submit}>
      <label className="block text-sm">{ru ? "Текст вывода" : "Conclusion text"}
        <textarea className="mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2"
          value={text} maxLength={CONCLUSION_LIMIT} rows={4} required disabled={busy} onChange={event => setText(event.target.value)} />
      </label>
      <fieldset className="divide-y divide-rule" disabled={busy}>
        <legend className="text-sm font-medium">{ru ? "Выберите доказательства из текущей версии" : "Select evidence from the current version"}</legend>
        {items.map(item => {
          const key = identity(item);
          const checked = selected.includes(key);
          return <label key={key} className="flex min-w-0 items-start gap-3 py-2 text-sm">
            <input type="checkbox" className="mt-1 accent-brand" checked={checked} disabled={!checked && references.length >= CONCLUSION_CITATION_LIMIT}
              onChange={event => setSelected(previous => event.target.checked ? [...previous, key] : previous.filter(value => value !== key))} />
            <span className="min-w-0">
              <span className="block">{item.reference} · {kindNames[item.type][lang]} · {item.chain === "tron" ? "TRON" : "BTC"}</span>
              {item.address && <span className="block break-all font-mono text-xs text-ink-soft">{item.address}{item.destination && ` → ${item.destination}`}</span>}
            </span>
          </label>;
        })}
      </fieldset>
      {missing && <div className="space-y-2 text-sm text-warn">
        <p>{ru ? "Часть выбранных доказательств осталась в предыдущей версии." : "Some selected evidence belongs to an earlier version."}</p>
        <button type="button" className={button} disabled={busy} onClick={() => setSelected(items.filter(item => selected.includes(identity(item))).map(identity))}>
          {ru ? "Оставить доступные доказательства" : "Keep available evidence"}
        </button>
      </div>}
      {dirty && <p className="text-sm text-ink-soft">{ru ? "Сначала сохраните правки графа и кейса." : "Save your graph and case changes first."}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={`${button} bg-brand font-semibold text-brand-ink`}
          disabled={busy || dirty || stale || missing || !text.trim() || references.length === 0}>
          {ru ? "Сохранить вывод" : "Save conclusion"}
        </button>
        {stale && <button type="button" className={button} onClick={() => void reload()} disabled={busy || dirty}>
          {ru ? "Загрузить последнюю версию" : "Load latest version"}
        </button>}
        <button type="button" className={button} disabled={busy} onClick={() => {
          setEditing(false); setError(""); setMessage("");
        }}>{ru ? "Отмена" : "Cancel"}</button>
      </div>
    </form>}
    {error && <p role="alert" className="text-sm text-warn">{error}</p>}
    {message && <p role="status" className="text-sm">{message}</p>}
  </section>;
}
