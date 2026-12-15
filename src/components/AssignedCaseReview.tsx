"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { RelationGraph } from "@/components/RelationGraph";
import { useBrowserSession } from "@/lib/storage/use-session";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { flagText } from "@/lib/i18n/report";
import { transactionUrl } from "@/lib/risk/evidence";
import { caseReviewStatusText, reviewGraphAnchor, type ReviewDecision, type ReviewPacket, type ReviewRevision } from "@/lib/cases/review";
import { reviewDetailPath } from "@/lib/cases/review-inbox";
import { buildReviewGraph, reviewEvidenceAnchor } from "@/lib/cases/review-graph";
import { formatEvidenceAmount } from "@/lib/cases/evidence";

const button = "rounded-lg border border-rule px-4 py-2 text-sm hover:border-brand disabled:opacity-50";
const field = "mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2";
const evidenceKind = {
  attached_check: ["Прикреплённая проверка", "Attached check"],
  deep_check: ["Глубокая проверка", "Deep check"],
  path_saved: ["Сохранённый путь", "Saved path"],
};

export function AssignedCaseReview({ id, lang, url, publicKey, origin }: { origin: string; id: string; lang: Lang; url: string; publicKey: string }) {
  const session = useBrowserSession(url, publicKey);
  const ru = lang === "ru";
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    const hash = window.location.hash === `#${reviewGraphAnchor}` ? window.location.hash : "";
    const query = new URLSearchParams({ next: href(reviewDetailPath(id, origin, hash), lang) });
    return <a className={button} href={`${href("/account", lang)}?${query}`}>{ru ? "Войти через кабинет" : "Sign in through your account"}</a>;
  }
  return <Packet key={`${session.user.id}:${id}`} id={id} lang={lang} origin={origin} token={session.access_token} />;
}

function Packet({ id, token, lang, origin }: { origin: string; id: string; token: string; lang: Lang }) {
  const ru = lang === "ru";
  const path = `/api/case-review/${id}`;
  const [data, setData] = useState<{ packet: ReviewPacket; revision?: ReviewRevision; canDecide: boolean }>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [action, setAction] = useState<ReviewDecision>("approved");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void fetch(path, { cache: "no-store", signal: controller.signal, headers: { Authorization: `Bearer ${token}` } }).then(async response => {
      if (!response.ok) throw new Error("unavailable");
      const body = await response.json();
      if (!controller.signal.aborted) { setData(body); setFailed(false); }
    }).catch(() => {
      if (!controller.signal.aborted) { setData(undefined); setFailed(true); }
    });
    return () => controller.abort();
  }, [attempt, path, token]);
  useEffect(() => {
    function reopen(event: PageTransitionEvent) {
      if (!event.persisted) return;
      setData(undefined);
      setFailed(false);
      setAttempt(value => value + 1);
    }
    window.addEventListener("pageshow", reopen);
    return () => window.removeEventListener("pageshow", reopen);
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!data?.canDecide || busy || !note.trim()) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(path, { method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action, note: note.trim() }),
      });
      if (!response.ok) {
        if (response.status === 404 || response.status === 409) setAttempt(value => value + 1);
        throw new Error("unavailable");
      }
      setData({ ...data, canDecide: false });
      setAttempt(value => value + 1);
    } catch { setError(ru ? "Решение не удалось записать. Проверьте текущий статус." : "The decision could not be recorded. Check the current status."); }
    finally { setBusy(false); }
  }

  if (failed) return <p role="alert">{ru ? "Материалы рецензирования недоступны для этого аккаунта." : "The review materials are unavailable for this account."}</p>;
  if (!data) return <p role="status">{ru ? "Загружаем материалы…" : "Loading review materials…"}</p>;
  const { packet, revision, canDecide } = data;
  const { review } = packet;
  const previous = revision?.previous;
  return <article className="glass space-y-5 rounded-xl p-4 sm:p-5">
    <section className="space-y-2">
      <h2 className="break-words text-xl font-semibold">{packet.title}</h2>
      <p className="text-sm text-ink-soft">{ru ? `Вывод версии ${review.case_version} · доказательства версии ${packet.evidenceVersion}`
        : `Conclusion in version ${review.case_version} · evidence from version ${packet.evidenceVersion}`}</p>
      <p className="whitespace-pre-wrap break-words">{packet.conclusion}</p>
    </section>
    {revision && <section aria-labelledby="review-revision-heading" className="space-y-2 rounded-lg border border-rule p-3 text-sm">
      <h3 id="review-revision-heading" className="font-semibold">{ru ? "Что изменилось" : "What changed"}</h3>
      <p className="whitespace-pre-wrap break-words">{revision.note}</p>
      {previous && <details className="space-y-2">
        <summary className="cursor-pointer text-brand">{ru ? `Предыдущая версия ${previous.version}` : `Previous version ${previous.version}`}</summary>
        {previous.decisionNote && <div>
          <p className="font-medium">{ru ? "Замечание рецензента" : "Reviewer feedback"}</p>
          <p className="whitespace-pre-wrap break-words">{previous.decisionNote}</p>
        </div>}
        <div>
          <p className="font-medium">{ru ? "Предыдущий вывод" : "Previous conclusion"}</p>
          <p className="whitespace-pre-wrap break-words">{previous.conclusion}</p>
        </div>
        {previous.removed.length > 0 && <p>
          {ru ? "Источники, убранные из вывода" : "Evidence removed from the conclusion"}
          {" · "}{previous.removed.map(item => `${item.reference} (${item.chain === "tron" ? "TRON" : "BTC"})`).join(", ")}
        </p>}
        <a className="text-brand underline" href={href(reviewDetailPath(previous.id, origin), lang)}>
          {ru ? "Открыть прежние материалы" : "Open previous materials"}
        </a>
      </details>}
    </section>}
    <ReviewGraphSection packet={packet} lang={lang} />
    <section>
      <h3 className="font-semibold">{ru ? "Доказательства" : "Evidence"}</h3>
      {packet.evidence.map(item => <details key={item.reference} className="mt-2 rounded-lg border border-rule p-3 text-sm">
        <summary className="cursor-pointer">{item.reference} · {evidenceKind[item.type][ru ? 0 : 1]} · {item.chain === "tron" ? "TRON" : "BTC"}
          {previous?.addedReferences.includes(item.reference) && <span className="ml-2 text-brand">{ru ? "Добавлено" : "Added"}</span>}
        </summary>
        <div id={reviewEvidenceAnchor(item.reference)} className="scroll-mt-24" />
        <p className="mt-2 break-all font-mono text-xs">{item.address}{item.destination && ` → ${item.destination}`}</p>
        <p className="break-all text-ink-soft">{fmtDateTime(item.at, lang, true)} UTC · {item.id}</p>
        {item.risk && <div className="mt-2">
          <p>{item.risk.score === null ? (ru ? "Недостаточно данных для оценки" : "Insufficient data for a score") : `${item.risk.score}/100`}
            {!item.risk.complete && (ru ? " · Неполная проверка" : " · Partial check")}</p>
          {item.risk.flags.map(flag => <p key={flag.code}>{flagText(flag, lang, item.chain).title}</p>)}
        </div>}
        {item.transfers.map(tx => <div key={`${tx.edgeId}:${tx.txId}`} className="mt-2 space-y-1 border-t border-rule pt-2">
          <p className="break-all font-mono text-xs">{tx.from} → {tx.to}</p>
          <p>{formatEvidenceAmount(tx, lang)}{tx.timestamp && ` · ${fmtDateTime(new Date(tx.timestamp).toISOString(), lang, true)} UTC`}</p>
          <a className="break-all text-brand underline" href={transactionUrl(tx)} target="_blank" rel="noreferrer">{tx.txId}</a>
        </div>)}
        {item.transferCount > item.transfers.length && <p className="mt-2">{ru ? "Показано переводов" : "Transfers shown"} · {item.transfers.length} / {item.transferCount}</p>}
        {!item.transferCount && <p className="mt-2 text-ink-soft">{ru ? "В источнике нет переводов с хешем." : "This source has no transfers with a transaction hash."}</p>}
      </details>)}
    </section>
    <section className="space-y-2" aria-labelledby="review-decision-heading">
      <h3 id="review-decision-heading" className="font-semibold">{ru ? "Решение рецензента" : "Reviewer decision"}</h3>
      <p role="status" className="text-sm">{review.revoked_at ? (ru ? "Доступ отозван" : "Access revoked")
        : caseReviewStatusText[review.status][lang]}</p>
      {review.decision_note && <p className="whitespace-pre-wrap break-words text-sm">{review.decision_note}</p>}
      {review.decided_at && <p className="text-sm text-ink-soft">{fmtDateTime(review.decided_at, lang, true)} UTC</p>}
      {canDecide && <form className="space-y-3" onSubmit={submit}>
        <label className="block text-sm">{ru ? "Действие" : "Action"}
          <select className={field} value={action} onChange={event => setAction(event.target.value as ReviewDecision)} disabled={busy}>
            <option value="approved">{ru ? "Одобрить" : "Approve"}</option>
            <option value="changes_requested">{ru ? "Вернуть на доработку" : "Request changes"}</option>
          </select>
        </label>
        <label className="block text-sm">{ru ? "Обоснование" : "Decision note"}
          <textarea className={field} value={note} onChange={event => setNote(event.target.value)} maxLength={2000} rows={3} required disabled={busy} />
        </label>
        <button className={`${button} bg-brand font-semibold text-brand-ink`} disabled={busy || !note.trim()}>{ru ? "Сохранить решение" : "Record decision"}</button>
      </form>}
      {error && <p role="alert" className="text-sm text-warn">{error}</p>}
    </section>
  </article>;
}

function ReviewGraphSection({ packet, lang }: { packet: ReviewPacket; lang: Lang }) {
  const ru = lang === "ru";
  const panel = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(() => typeof window !== "undefined" && window.location.hash === `#${reviewGraphAnchor}`);
  const view = useMemo(() => open ? buildReviewGraph(packet.evidence, packet.positions) : undefined, [open, packet.evidence, packet.positions]);
  useEffect(() => {
    if (window.location.hash === `#${reviewGraphAnchor}`) panel.current?.scrollIntoView({ block: "start" });
  }, []);

  return <details id={reviewGraphAnchor} ref={panel} open={open} onToggle={event => setOpen(event.currentTarget.open)}
    className="scroll-mt-24 space-y-3 rounded-xl border border-rule p-3 sm:p-4">
    <summary className="cursor-pointer font-semibold">{ru ? "Граф доказательств" : "Evidence graph"}</summary>
    <p className="text-sm text-ink-soft">
      {ru ? `На графе показаны переводы из доказательств версии ${packet.evidenceVersion}, приложенных к выводу версии ${packet.review.case_version}.`
        : `The graph shows cited transfers from version ${packet.evidenceVersion} for the conclusion in version ${packet.review.case_version}.`}
    </p>
    {packet.evidence.some(item => item.transfers.length < item.transferCount) && <p className="text-sm text-ink-soft">
      {ru ? "В граф включено до 20 переводов из каждого доказательства." : "The graph includes up to 20 transfers per evidence item."}
    </p>}
    {view && (view.graph.nodes.length > 0
      ? <RelationGraph graph={view.graph} evidenceLinks={view.references} workspace lang={lang} />
      : <p className="text-sm text-ink-soft">{ru ? "В этих материалах нет адресов для графа." : "These materials have no addresses to plot."}</p>)}
  </details>;
}
