"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { personalSourceUrl } from "@/lib/entities/model";
import { reviewConfidence, labelReviewDecisions, type EntityReviews, type ReviewConfidence, type LabelReviewDecision } from "@/lib/entities/reviews";
import { fmtDateTime, type Lang } from "@/lib/i18n";
import { personalCategoryLabel } from "@/lib/lists/model";
import { ownerFetch } from "@/lib/api/client";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input, Select, Textarea, Field } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { Disclosure } from "@/components/ui/Disclosure";

const endpoint = "/api/entities/reviews";
const decisions: Record<LabelReviewDecision, Record<Lang, string>> = {
  confirmed: { ru: "Связь подтверждена", en: "Association confirmed" },
  disputed: { ru: "Связь оспорена", en: "Association disputed" },
  outdated: { ru: "Метка устарела", en: "Label is outdated" },
};
const confidenceLabels: Record<ReviewConfidence, Record<Lang, string>> = {
  low: { ru: "Низкая", en: "Low" }, medium: { ru: "Средняя", en: "Medium" }, high: { ru: "Высокая", en: "High" },
};

/** The owner's decision on a label, by word and shape: confirmed with a tick, disputed red, outdated grey. */
function Verdict({ decision, lang }: { decision: LabelReviewDecision; lang: Lang }) {
  if (decision === "confirmed") return <StatusBadge status="ok">{decisions.confirmed[lang]}</StatusBadge>;
  return <Badge tone={decision === "disputed" ? "danger" : "neutral"}>{decisions[decision][lang]}</Badge>;
}

async function readReviews(address: string, token: string, signal?: AbortSignal, before?: number) {
  const query = new URLSearchParams({ address });
  if (before !== undefined) query.set("before", String(before));
  const response = await ownerFetch(`${endpoint}?${query}`, token, { signal });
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
  const [decision, setDecision] = useState<LabelReviewDecision>("confirmed");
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
      const response = await ownerFetch(endpoint, token, { method: "POST", json: { ...body, id: pending.current.id } });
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
  return <section className="space-y-3 border-t border-rule pt-5 text-sm" aria-label={ru ? "Проверка личной метки" : "Personal label review"}>
    <h3 className="type-h3">{ru ? "Проверка личной метки" : "Personal label review"}</h3>
    {loading && <p role="status" className="text-ink-soft">{ru ? "Загружаем решения…" : "Loading decisions…"}</p>}
    {entry && <div className="space-y-2">
      <p className="flex flex-wrap items-center gap-2">{!entry.active ? <Badge>{ru ? "Метка в архиве" : "Label archived"}</Badge>
        : current ? <Verdict decision={current.decision} lang={lang} />
          : <Badge tone="warn">{ru ? "Текущая метка не проверена" : "Current label has not been reviewed"}</Badge>}
        {current && entry.active && <span className="type-meta text-ink-soft">{fmtDateTime(current.reviewed_at, lang, true)} UTC
          {current.confidence && ` · ${ru ? "уверенность" : "confidence"} · ${confidenceLabels[current.confidence][lang].toLowerCase()}`}</span>}
      </p>
      {current && entry.active && <p className="break-words">{current.rationale}</p>}
      {entry.active && current?.evidence_url && personalSourceUrl(current.evidence_url) && <a className="link inline-flex min-h-11 items-center font-semibold" href={personalSourceUrl(current.evidence_url)} target="_blank" rel="noreferrer">
        {ru ? "Доказательство ↗" : "Evidence ↗"}
      </a>}
    </div>}
    {entry?.active && !editing && <Button size="sm" disabled={loading} onClick={() => setEditing(true)}>
      {ru ? "Записать решение" : "Record decision"}
    </Button>}
    {entry?.active && editing && <form className="space-y-4" onSubmit={save}>
      <fieldset className="space-y-4" disabled={saving || loading || older}>
        <p className="break-words text-ink-soft">{ru ? "Проверяемая метка" : "Label under review"} · {entry.label}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={ru ? "Решение" : "Decision"}>
            <Select className="w-full" value={decision} onChange={event => setDecision(event.target.value as LabelReviewDecision)}>
              {labelReviewDecisions.map(value => <option key={value} value={value}>{decisions[value][lang]}</option>)}
            </Select>
          </Field>
          {decision === "confirmed" && <Field label={ru ? "Уверенность" : "Confidence"}>
            <Select className="w-full" value={confidence} onChange={event => setConfidence(event.target.value as ReviewConfidence)}>
              {reviewConfidence.map(value => <option key={value} value={value}>{confidenceLabels[value][lang]}</option>)}
            </Select>
          </Field>}
        </div>
        <Field label={ru ? "Основание решения" : "Rationale"} required>
          <Textarea className="w-full" rows={2} maxLength={500} value={rationale} onChange={event => setRationale(event.target.value)} />
        </Field>
        <Field label={ru ? "Ссылка на доказательство" : "Evidence URL"} required={decision === "confirmed"} optionalLabel={ru ? "необязательно" : "optional"}>
          <Input className="w-full" type="url" maxLength={1000} spellCheck={false} value={evidence} onChange={event => setEvidence(event.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" className="max-sm:w-full" disabled={!rationale.trim()}>{ru ? "Сохранить решение" : "Save decision"}</Button>
          <Button className="max-sm:w-full" onClick={() => setEditing(false)}>{ru ? "Отмена" : "Cancel"}</Button>
        </div>
      </fieldset>
    </form>}
    {notice && <p role="status">{notice}</p>}
    {error && <Notice kind="error" live
      action={!data && !loading ? <Button size="sm" onClick={() => { setError(""); refresh(); }}>{ru ? "Загрузить снова" : "Retry loading"}</Button> : undefined}>{error}</Notice>}
    {Boolean(data?.reviews.length) && <Disclosure summary={ru ? "История решений" : "Decision history"} count={data?.reviews.length}>
      <ol className="mt-1 divide-y divide-rule">
        {data?.reviews.map(review => {
          const proof = review.evidence_url && personalSourceUrl(review.evidence_url);
          const labelSource = personalSourceUrl(review.label_source);
          return <li key={review.id} className="space-y-1 py-3">
            <p className="flex flex-wrap items-center gap-2"><Verdict decision={review.decision} lang={lang} />
              <span className="type-meta text-ink-soft">{fmtDateTime(review.reviewed_at, lang, true)} UTC
                {review.confidence && ` · ${confidenceLabels[review.confidence][lang].toLowerCase()}`}</span></p>
            <p className="break-words">{review.rationale}</p>
            <p className="break-words text-ink-soft">{review.label} · {personalCategoryLabel[review.label_category][lang]} · {fmtDateTime(review.label_updated_at, lang)} UTC</p>
            <div className="flex flex-wrap gap-3">
              {proof && <a className="link inline-flex min-h-11 items-center" href={proof} target="_blank" rel="noreferrer">{ru ? "Доказательство" : "Evidence"}</a>}
              {labelSource && <a className="link inline-flex min-h-11 items-center" href={labelSource} target="_blank" rel="noreferrer">{ru ? "Источник метки" : "Label source"}</a>}
            </div>
            {!labelSource && review.label_source && <p className="break-all text-ink-soft">{review.label_source}</p>}
          </li>;
        })}
      </ol>
      {data?.more && <Button size="sm" className="my-2" disabled={older || loading || saving} onClick={() => void loadOlder()}>
        {ru ? "Показать прежние решения" : "Show earlier decisions"}
      </Button>}
    </Disclosure>}
  </section>;
}
