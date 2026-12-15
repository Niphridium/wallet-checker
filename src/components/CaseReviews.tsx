"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import type { CaseView } from "@/lib/cases/model";
import { caseReviewStatusText, type AssignedReview } from "@/lib/cases/review";

const button = "rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand disabled:opacity-50";

export function CaseReviews({ view, token, lang, canAssign }: { view: CaseView; token: string; lang: Lang; canAssign: boolean }) {
  const ru = lang === "ru";
  const endpoint = `/api/cases/${view.item.id}/reviews`;
  const version = view.document.conclusion?.savedInVersion;
  const [rows, setRows] = useState<AssignedReview[]>();
  const [email, setEmail] = useState("");
  const [priorReviewId, setPriorReviewId] = useState<string>();
  const [revisionNote, setRevisionNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState(false);
  const operation = useRef<{ id: string; key: string } | undefined>(undefined);
  const active = rows?.some(row => row.case_version === version && !row.revoked_at);
  const previous = rows?.find(row => row.id === priorReviewId && row.can_resubmit && version && row.case_version < version);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(endpoint, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("unavailable");
      const result = await response.json();
      if (!controller.signal.aborted) { setRows(result.reviews); setLoadError(false); }
    }).catch(() => { if (!controller.signal.aborted) setLoadError(true); });
    return () => controller.abort();
  }, [endpoint, token, revision]);

  async function assign(event: FormEvent) {
    event.preventDefault();
    if (!version || !canAssign || busy || active || (priorReviewId && !previous)) return;
    const body = previous
      ? { priorReviewId: previous.id, revisionNote: revisionNote.trim(), version }
      : { email: email.trim().toLowerCase(), version };
    const key = JSON.stringify(body);
    if (operation.current?.key !== key) operation.current = { key, id: crypto.randomUUID() };
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(endpoint, { method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, id: operation.current.id }),
      });
      const result = await response.json();
      if (!response.ok) {
        setMessage(result.error === "self_review" ? (ru ? "Укажите почту другого участника." : "Enter another participant’s email.")
          : result.error === "conflict" ? (ru ? "Вывод или назначение изменились. Обновите кейс." : "The conclusion or assignment changed. Reload the case.")
            : (ru ? "Не удалось назначить рецензента." : "Could not assign the reviewer."));
      } else {
        operation.current = undefined;
        setEmail("");
        setPriorReviewId(undefined);
        setRevisionNote("");
        setMessage(previous ? (ru ? "Доработка отправлена тому же рецензенту." : "The revision is assigned to the same reviewer.")
          : (ru ? "Рецензент назначен. Ссылка доступна в списке." : "Reviewer assigned. The link is available below."));
      }
      setRevision(value => value + 1);
    } catch {
      setMessage(ru ? "Назначение не подтверждено. Можно повторить." : "The assignment could not be confirmed. You can retry.");
    } finally { setBusy(false); }
  }

  async function revoke(id: string) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/case-review/${id}`, { method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ action: "revoke" }),
      });
      if (!response.ok) throw new Error("unavailable");
      setRevision(value => value + 1);
      setMessage(ru ? "Доступ отозван." : "Access revoked.");
    } catch { setMessage(ru ? "Не удалось отозвать доступ." : "Could not revoke access."); }
    finally { setBusy(false); }
  }

  return <section aria-labelledby="case-reviews-heading" className="glass min-w-0 space-y-4 rounded-xl p-4 sm:p-5">
    <h3 id="case-reviews-heading" className="text-lg font-semibold">{ru ? "Рецензирование кейса" : "Case review"}</h3>
    {!rows && <p role="status" className="text-sm text-ink-soft">{loadError
      ? (ru ? "Рецензирование пока недоступно." : "Reviews are currently unavailable.")
      : (ru ? "Загружаем назначения…" : "Loading assignments…")}</p>}
    {rows && version && canAssign && !active && !priorReviewId && <form className="space-y-2" onSubmit={assign}>
      <p className="text-sm text-ink-soft">{ru ? `Рецензент увидит вывод версии ${version} и выбранные доказательства. Ссылку можно передать вручную.`
        : `The reviewer can see the conclusion in version ${version} and its cited evidence. Share the link directly.`}</p>
      <label className="block text-sm">{ru ? "Подтверждённая почта рецензента" : "Reviewer’s verified email"}
        <input className="mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2" type="email" maxLength={254}
          value={email} onChange={event => setEmail(event.target.value)} disabled={busy} required />
      </label>
      <button className={`${button} bg-brand font-semibold text-brand-ink`} disabled={busy || !email.trim()}>
        {ru ? "Назначить рецензента" : "Assign reviewer"}
      </button>
    </form>}
    {rows?.length === 0 && !version && <p className="text-sm text-ink-soft">{ru ? "Сначала сохраните вывод аналитика." : "Save an analyst conclusion first."}</p>}
    {rows && rows.length > 0 && <ul className="divide-y divide-rule">
      {rows.map(row => {
        const path = href(`/review/case?id=${row.id}`, lang);
        const canResubmit = Boolean(row.can_resubmit && version && row.case_version < version && canAssign && !active
          && !rows.some(item => item.prior_review_id === row.id && !item.revoked_at));
        return <li key={row.id} className="space-y-2 py-3 text-sm">
          <p className="font-medium">{ru ? "Версия" : "Version"} {row.case_version} · {caseReviewStatusText[row.status][lang]}
            {row.revoked_at && (ru ? " · Доступ отозван" : " · Access revoked")}</p>
          <p className="break-all text-ink-soft">{row.reviewer_email} · {fmtDateTime(row.created_at, lang)} UTC</p>
          {row.decision_note && <p className="whitespace-pre-wrap break-words">{row.decision_note}</p>}
          {row.revision_note && <p className="whitespace-pre-wrap break-words">
            <span className="font-medium">{ru ? "Что изменилось" : "What changed"}</span><br />{row.revision_note}
          </p>}
          {row.decided_at && <p className="text-ink-soft">{fmtDateTime(row.decided_at, lang, true)} UTC</p>}
          <div className="flex flex-wrap items-center gap-2">
            <a className="text-brand underline" href={path}>{ru ? "Открыть материалы" : "Open materials"}</a>
            {row.status === "approved" && <a className={button} href={href(`/review/case/handoff?id=${row.id}`, lang)}>
              {ru ? "Черновик передачи" : "Handoff draft"}
            </a>}
            {!row.revoked_at && <>
              <button className={button} type="button" onClick={() => {
                void navigator.clipboard.writeText(new URL(path, window.location.origin).href)
                  .then(() => setMessage(ru ? "Ссылка скопирована." : "Link copied."), () => setMessage(ru ? "Скопируйте адрес ссылки «Открыть материалы»." : "Copy the address from Open materials."));
              }}>{ru ? "Копировать ссылку" : "Copy link"}</button>
              <button className={button} type="button" disabled={busy} onClick={() => void revoke(row.id)}>{ru ? "Отозвать доступ" : "Revoke access"}</button>
            </>}
            {canResubmit && priorReviewId !== row.id && <button className={button} type="button" disabled={busy} onClick={() => {
              setPriorReviewId(row.id);
              setRevisionNote("");
              setMessage("");
            }}>{ru ? "Отправить доработку" : "Submit revision"}</button>}
          </div>
          {row.can_resubmit && version === row.case_version && canAssign && <p className="text-ink-soft">
            {ru ? "Сохраните обновлённый вывод, чтобы отправить доработку." : "Save an updated conclusion to submit a revision."}
          </p>}
          {priorReviewId === row.id && <form className="space-y-2 border-t border-rule pt-3" onSubmit={assign}>
            {canResubmit && <label className="block">
              {ru ? `Что изменилось в версии ${version}?` : `What changed in version ${version}?`}
              <textarea className="mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2" rows={3} maxLength={2000}
                value={revisionNote} onChange={event => setRevisionNote(event.target.value)} disabled={busy} required />
            </label>}
            <div className="flex flex-wrap gap-2">
              <button className={`${button} bg-brand font-semibold text-brand-ink`} disabled={busy || !canResubmit || !revisionNote.trim()}>
                {ru ? "Отправить тому же рецензенту" : "Send to the same reviewer"}
              </button>
              <button className={button} type="button" disabled={busy} onClick={() => { setPriorReviewId(undefined); setRevisionNote(""); }}>
                {ru ? "Отмена" : "Cancel"}
              </button>
            </div>
          </form>}
        </li>;
      })}
    </ul>}
    {message && <p role="status" className="text-sm">{message}</p>}
  </section>;
}
