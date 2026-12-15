"use client";

import { useEffect, useState } from "react";
import type { Lang } from "@/lib/i18n";
import type { RuleTask } from "@/lib/risk/decision-rules";
import { ruleRequest } from "@/lib/risk/rule-request";
import { RuleTrace } from "./RuleTrace";

const button = "rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand disabled:opacity-50";

export function RuleTaskInbox({ token, owner, lang }: { token: string; owner: string; lang: Lang }) {
  const ru = lang === "ru";
  const [data, setData] = useState<{ tasks: RuleTask[]; more: boolean }>();
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void ruleRequest<{ tasks: RuleTask[]; more: boolean }>(token, undefined, "?view=tasks&page=" + page, controller.signal).then(next => {
      if (!controller.signal.aborted) { setData(next); setError(false); }
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [page, refresh, token]);
  function move(next: number) { setPage(next); setData(undefined); setError(false); }
  return <section id="rule-tasks" className="glass scroll-mt-20 space-y-3 rounded-xl p-4">
    <h2 className="text-lg font-semibold">{ru ? "Задачи по правилам" : "Rule review tasks"}</h2>
    {error ? <button className={button} onClick={() => setRefresh(n => n + 1)}>{ru ? "Повторить загрузку" : "Retry loading"}</button>
      : !data ? <p role="status">{ru ? "Загружаем задачи…" : "Loading tasks…"}</p>
      : data.tasks.length === 0 ? <p>{ru ? "Задач на этой странице пока нет." : "No tasks on this page."}</p> : null}
    {data?.tasks.map(task => <TaskRow key={task.id} task={task} token={token} owner={owner} lang={lang} onDone={() => setRefresh(n => n + 1)} />)}
    {(page > 0 || data?.more) && <div className="flex gap-2">
      <button className={button} disabled={page === 0} onClick={() => move(page - 1)}>{ru ? "Назад" : "Previous"}</button>
      <button className={button} disabled={!data?.more} onClick={() => move(page + 1)}>{ru ? "Дальше" : "Next"}</button></div>}
  </section>;
}

function TaskRow({ task, token, owner, lang, onDone }: { task: RuleTask; token: string; owner: string; lang: Lang; onDone: () => void }) {
  const ru = lang === "ru";
  const [note, setNote] = useState("");
  const [decision, setDecision] = useState("cleared");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const assigned = task.reviewer_id === owner;
  const title = task.decision === "cleared" ? (ru ? "Разбор завершён" : "Reviewed") :
    task.decision === "escalated" ? (ru ? "Требует эскалации" : "Escalation required") : (ru ? "Ожидает решения" : "Pending");
  return <details className="rounded-lg border border-rule p-3 text-sm">
    <summary className="cursor-pointer break-all font-medium">{task.evidence.title} · {task.evidence.chain === "bitcoin" ? "BTC" : "TRON"} · {task.evidence.address.slice(0, 7)}…{task.evidence.address.slice(-5)} · {title}</summary>
    <p className="mt-2 break-all font-mono">{task.evidence.address}</p>
    <p>{assigned ? (ru ? "Назначено вам" : "Assigned to you") : (ru ? "Передано аналитику" : "Assigned to an analyst")} · {task.evidence.match === "all" ?
      (ru ? "Все условия" : "All conditions") : (ru ? "Хотя бы одно условие" : "Any condition")}</p>
    <RuleTrace result={task.evidence.trial} lang={lang} />
    {task.decision ? <p className="mt-2 whitespace-pre-wrap break-words">{title} · {task.decision_note}</p> : assigned && <form className="mt-3 space-y-2" onSubmit={async e => {
      e.preventDefault(); if (!note.trim() || busy) return; setBusy(true); setError(false);
      try { await ruleRequest(token, { action: "resolve", id: task.id, decision, note }); onDone(); }
      catch { setError(true); } finally { setBusy(false); }
    }}>
      <label className="block">{ru ? "Решение аналитика" : "Analyst decision"} <select className={button + " bg-paper"} value={decision} onChange={e => setDecision(e.target.value)}>
        <option value="cleared">{ru ? "Завершить разбор" : "Complete review"}</option><option value="escalated">{ru ? "Требуется эскалация" : "Escalation required"}</option>
      </select></label>
      <label className="block">{ru ? "Основание решения" : "Reason for decision"}<textarea required maxLength={1000} className="mt-1 block w-full rounded-lg border border-rule bg-paper p-2" value={note} onChange={e => setNote(e.target.value)} /></label>
      <button className={button} disabled={busy || !note.trim()}>{ru ? "Закрыть задачу" : "Close task"}</button>
      {error && <p role="alert">{ru ? "Не удалось подтвердить решение. Обновите список задач." : "Could not confirm the decision. Refresh the task list."}</p>}
    </form>}
  </details>;
}
