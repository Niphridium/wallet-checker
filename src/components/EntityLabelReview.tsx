"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { personalSourceUrl } from "@/lib/entities/model";
import { reviewConfidence, reviewDecisions, type EntityReviews, type ReviewConfidence, type ReviewDecision } from "@/lib/entities/reviews";
import { fmtDateTime, type Lang } from "@/lib/i18n";
import { personalCategoryLabel } from "@/lib/lists/model";

const endpoint = "/api/entities/reviews";
const button = "rounded-lg border border-rule px-4 py-2 text-sm font-medium hover:border-brand disabled:opacity-50";
const field = "mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm";
const link = "text-brand underline";
const decisions: Record<ReviewDecision, Record<Lang, string>> = {
  confirmed: { ru: "Связь подтверждена", en: "Association confirmed" },
  disputed: { ru: "Связь оспорена", en: "Association disputed" },
  outdated: { ru: "Метка устарела", en: "Label is outdated" },
};
const confidenceLabels: Record<ReviewConfidence, Record<Lang, string>> = {
  low: { ru: "Низкая", en: "Low" }, medium: { ru: "Средняя", en: "Medium" }, high: { ru: "Высокая", en: "High" },
};

async function readReviews(address: string, token: string, signal?: AbortSignal, before?: number) {
  const query = new URLSearchParams({ address });
  if (before !== undefined) query.set("before", String(before));
  const response = await fetch(`${endpoint}?${query}`, { cache: "no-store", signal, headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error("unavailable");
  return await response.json() as EntityReviews;
}

export function EntityLabelReview({ address, token, lang, hasPersonal }: { address: string; token: string; lang: Lang; hasPersonal: boolean }) {
  const ru = lang === "ru";
  const [data, setData] = useState<EntityReviews>();
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [older, setOlder] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [decision, setDecision] = useState<ReviewDecision>("confirmed");
  const [confidence, setConfidence] = useState<ReviewConfidence>("medium");
  const [rationale, setRationale] = useState("");
  const [evidence, setEvidence] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const pending = useRef<{ key: string; id: string } | undefined>(undefined);
  const entry = data?.entry;
  const latest = data?.reviews[0];
  const current = latest?.label_updated_at === entry?.updated_at ? latest : undefined;

  useEffect(() => {
    const controller = new AbortController();
    void readReviews(address, token, controller.signal).then(value => {
      if (!controller.signal.aborted) setData(value);
    }).catch(() => {
      if (!controller.signal.aborted) setError(ru ? "Не удалось загрузить историю." : "Could not load the review history.");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [address, token, ru, reload]);

  function refresh() {
    setLoading(true);
    setReload(previous => previous + 1);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!entry?.active || saving || loading || older) return;
    setError("");
    setNotice("");
    const entered = evidence.trim();
    if ((entered && !personalSourceUrl(entered)) || (decision === "confirmed" && !entered)) {
      setError(ru ? "Укажите действительную ссылку на доказательство." : "Enter a valid evidence link.");
      return;
    }
    const body = { entryId: entry.id, expected: latest?.revision ?? 0, labelUpdatedAt: entry.updated_at,
      decision, confidence: decision === "confirmed" ? confidence : null, rationale: rationale.trim(), evidenceUrl: entered };
    const key = JSON.stringify(body);
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
    setSaving(true);
    try {
      const response = await fetch(endpoint, {
        method: "POST", cache: "no-store", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, id: pending.current.id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setEditing(false);
      setRationale("");
      setEvidence("");
      pending.current = undefined;
      setNotice(ru ? "Решение сохранено." : "Decision saved.");
      refresh();
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : "";
      if (code === "conflict" || code === "archived") {
        setError(ru ? "Метка или история обновилась. Сверьте свежие данные перед сохранением." : "The label or history changed. Review the latest data before saving.");
        refresh();
      } else setError(ru ? "Не удалось сохранить решение. Попробуйте ещё раз." : "Could not save the decision. Try again.");
    } finally { setSaving(false); }
  }

  async function loadOlder() {
    const before = data?.reviews.at(-1)?.revision;
    if (!before || older || saving || loading) return;
    setOlder(true);
    setError("");
    try {
      const page = await readReviews(address, token, undefined, before);
      setData(previous => previous && { ...previous, reviews: [...previous.reviews, ...page.reviews], more: page.more });
    } catch {
      setError(ru ? "Не удалось загрузить прежние решения." : "Could not load earlier decisions.");
    } finally { setOlder(false); }
  }

  if (!entry && !hasPersonal) return null;
  return <section className="space-y-3 border-t border-rule pt-4 text-sm" aria-label={ru ? "Проверка личной метки" : "Personal label review"}>
    <h3 className="font-semibold">{ru ? "Проверка личной метки" : "Personal label review"}</h3>
    {loading && <p role="status" className="text-ink-soft">{ru ? "Загружаем решения…" : "Loading decisions…"}</p>}
    {entry && <div className="space-y-1">
      {!entry.active ? <p>{ru ? "Метка архивирована" : "Label archived"}</p>
        : <p>{current ? decisions[current.decision][lang] : (ru ? "Текущая метка не проверена" : "Current label has not been reviewed")}</p>}
      {current && entry.active && <p className="text-ink-soft">
        {fmtDateTime(current.reviewed_at, lang, true)} UTC
        {current.confidence && ` · ${ru ? "Уверенность" : "Confidence"} · ${confidenceLabels[current.confidence][lang]}`}
      </p>}
      {current && entry.active && <p className="break-words">{current.rationale}</p>}
      {entry.active && current?.evidence_url && personalSourceUrl(current.evidence_url) && <a className={link} href={personalSourceUrl(current.evidence_url)} target="_blank" rel="noreferrer">
        {ru ? "Доказательство" : "Evidence"}
      </a>}
    </div>}
    {entry?.active && !editing && <button type="button" className={button} disabled={loading} onClick={() => setEditing(true)}>
      {ru ? "Записать решение" : "Record decision"}
    </button>}
    {entry?.active && editing && <form className="space-y-3" onSubmit={save}>
      <fieldset className="space-y-3" disabled={saving || loading || older}>
        <p className="break-words text-ink-soft">{ru ? "Проверяемая метка" : "Label under review"} · {entry.label}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>{ru ? "Решение" : "Decision"}
            <select className={field} value={decision} onChange={event => setDecision(event.target.value as ReviewDecision)}>
              {reviewDecisions.map(value => <option key={value} value={value}>{decisions[value][lang]}</option>)}
            </select>
          </label>
          {decision === "confirmed" && <label>{ru ? "Уверенность" : "Confidence"}
            <select className={field} value={confidence} onChange={event => setConfidence(event.target.value as ReviewConfidence)}>
              {reviewConfidence.map(value => <option key={value} value={value}>{confidenceLabels[value][lang]}</option>)}
            </select>
          </label>}
        </div>
        <label className="block">{ru ? "Основание решения" : "Rationale"}
          <textarea className={field} rows={2} maxLength={500} required value={rationale} onChange={event => setRationale(event.target.value)} />
        </label>
        <label className="block">{ru ? "Ссылка на доказательство" : "Evidence URL"}
          <input className={field} type="url" maxLength={1000} required={decision === "confirmed"} value={evidence} onChange={event => setEvidence(event.target.value)} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button className={`${button} bg-brand text-brand-ink`} disabled={!rationale.trim()}>{ru ? "Сохранить решение" : "Save decision"}</button>
          <button type="button" className={button} onClick={() => setEditing(false)}>{ru ? "Отмена" : "Cancel"}</button>
        </div>
      </fieldset>
    </form>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="text-warn">{error}</p>}
    {!data && error && !loading && <button type="button" className={button} onClick={() => { setError(""); refresh(); }}>{ru ? "Загрузить снова" : "Retry loading"}</button>}
    {Boolean(data?.reviews.length) && <details className="rounded-lg border border-rule px-3 py-2">
      <summary className="cursor-pointer font-medium">{ru ? "История решений" : "Decision history"}</summary>
      <ol className="mt-1 divide-y divide-rule">
        {data?.reviews.map(review => {
          const proof = review.evidence_url && personalSourceUrl(review.evidence_url);
          const labelSource = personalSourceUrl(review.label_source);
          return <li key={review.id} className="space-y-1 py-2">
            <p className="font-medium">{decisions[review.decision][lang]}</p>
            <p className="text-ink-soft">{fmtDateTime(review.reviewed_at, lang, true)} UTC
              {review.confidence && ` · ${confidenceLabels[review.confidence][lang]}`}</p>
            <p className="break-words">{review.rationale}</p>
            <p className="break-words text-ink-soft">{review.label} · {personalCategoryLabel[review.label_category][lang]} · {fmtDateTime(review.label_updated_at, lang)} UTC</p>
            <div className="flex flex-wrap gap-3">
              {proof && <a className={link} href={proof} target="_blank" rel="noreferrer">{ru ? "Доказательство" : "Evidence"}</a>}
              {labelSource && <a className={link} href={labelSource} target="_blank" rel="noreferrer">{ru ? "Источник метки" : "Label source"}</a>}
            </div>
            {!labelSource && review.label_source && <p className="break-all text-ink-soft">{review.label_source}</p>}
          </li>;
        })}
      </ol>
      {data?.more && <button type="button" className={`${button} my-2`} disabled={older || loading || saving} onClick={() => void loadOlder()}>
        {ru ? "Показать прежние решения" : "Show earlier decisions"}
      </button>}
    </details>}
  </section>;
}
