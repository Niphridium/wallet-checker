"use client";

import Link from "next/link";
import { DemoListMatches } from "./DemoListMatches";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import {
  actionReasons, applicationChecks, applicationIds, applicationStatuses, availableReviewActions, findDemoApplication, initialReview, nextWorkflowStep,
  type ApplicationId, type ApplicationStatus, type ReviewAction, type ReviewEvent, type ReviewKind, type ReviewReason,
} from "@/lib/onboarding/demo-review";
import { defaultReviewWorkflow, workflowStepText, type ReviewWorkflow } from "@/lib/onboarding/review-workflow";
import { useBrowserSession } from "@/lib/storage/use-session";

const api = "/api/review";
const button = "inline-flex min-h-10 items-center rounded-lg border border-rule px-3 py-2 text-sm font-medium enabled:hover:border-brand disabled:opacity-50";
const field = "mt-1 block w-full min-w-0 rounded-lg border border-rule bg-paper px-3 py-2 text-sm";
const statusText: Record<ApplicationStatus, Record<Lang, string>> = {
  queued: { ru: "Новая", en: "New" }, reviewing: { ru: "На проверке", en: "Under review" },
  waiting: { ru: "Ждём сведения", en: "Awaiting information" }, approved: { ru: "Одобрена", en: "Approved" }, rejected: { ru: "Отклонена", en: "Rejected" },
};
const actionText: Record<ReviewAction, Record<Lang, string>> = {
  start: { ru: "Взять в работу", en: "Start review" }, request_info: { ru: "Запросить сведения", en: "Request information" },
  receive_demo: { ru: "Получить демо-ответ", en: "Receive demo reply" }, approve: { ru: "Одобрить", en: "Approve" },
  confirm_step: { ru: "Подтвердить этап", en: "Confirm step" },
  reject: { ru: "Отклонить", en: "Reject" }, reopen: { ru: "Переоткрыть", en: "Reopen" },
};
const reasonText: Record<ReviewReason, Record<Lang, string>> = {
  accepted_for_review: { ru: "Заявка принята на проверку", en: "Application accepted for review" },
  missing_evidence: { ru: "Не хватает подтверждения", en: "Evidence is missing" },
  clarify_details: { ru: "Нужно уточнить сведения", en: "Details need clarification" },
  demo_reply: { ru: "Получен ответ в учебном сценарии", en: "Reply received in the demo" },
  step_verified: { ru: "Результат этапа сверён", en: "Step evidence reviewed" },
  checks_complete: { ru: "Все проверки сценария пройдены", en: "All scenario checks passed" },
  details_unresolved: { ru: "Расхождения не устранены", en: "Discrepancies remain unresolved" },
  evidence_insufficient: { ru: "Подтверждений недостаточно", en: "Evidence is insufficient" },
  second_review: { ru: "Назначена повторная проверка", en: "A second review was opened" },
};
const checkText = {
  pass: { ru: "Сверено", en: "Matched" }, missing: { ru: "Нет сведений", en: "Missing" }, conflict: { ru: "Расхождение", en: "Discrepancy" },
};

type Summary = Pick<ReviewEvent, "application_id" | "revision" | "status" | "evidence_received" | "reviewed_at">;
type HistoryPage = { events: ReviewEvent[]; more: boolean; workflow: ReviewWorkflow };
type Application = NonNullable<ReturnType<typeof findDemoApplication>>;

function reviewPath(kind: ReviewKind, id?: ApplicationId) {
  return `/review/${kind}${id ? `?${new URLSearchParams({ application: id })}` : ""}`;
}

async function request<T>(token: string, query = "", body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(api + query, {
    method: body ? "POST" : "GET", signal, cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? "unavailable");
  return payload as T;
}

export function DemoReviewQueue({ kind, selected, lang, url, publicKey }: {
  kind: ReviewKind; selected?: ApplicationId; lang: Lang; url: string; publicKey: string;
}) {
  const session = useBrowserSession(url, publicKey);
  const ru = lang === "ru";
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    const query = new URLSearchParams({ next: href(reviewPath(kind, selected), lang) });
    return <Link className={button} href={`${href("/account", lang)}?${query}`}>{ru ? "Войти через кабинет" : "Sign in through your account"}</Link>;
  }
  return <SignedQueue key={`${session.user.id}:${kind}`} kind={kind} selected={selected} lang={lang} token={session.access_token} />;
}

function SignedQueue({ kind, selected, lang, token }: { kind: ReviewKind; selected?: ApplicationId; lang: Lang; token: string }) {
  const ru = lang === "ru";
  const [current, setCurrent] = useState<Summary[]>();
  const [filter, setFilter] = useState<ApplicationStatus | "all">("all");
  const [search, setSearch] = useState("");
  const [revision, setRevision] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void request<{ current: Summary[] }>(token, "", undefined, controller.signal).then(data => {
      if (!controller.signal.aborted) { setCurrent(data.current); setFailed(false); }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [revision, token]);

  if (!current) return failed ? <button className={button} onClick={() => setRevision(value => value + 1)}>
    {ru ? "Повторить загрузку очереди" : "Reload the queue"}
  </button> : <p role="status">{ru ? "Загружаем заявки…" : "Loading applications…"}</p>;

  const summaries = new Map(current.map(item => [item.application_id, item]));
  const text = search.trim().toLocaleLowerCase(lang);
  const applications = applicationIds.flatMap(id => {
    const app = findDemoApplication(id, kind);
    if (!app || (filter !== "all" && (summaries.get(id)?.status ?? "queued") !== filter)) return [];
    return !text || `${id} ${app.title[lang]}`.toLocaleLowerCase(lang).includes(text) ? [app] : [];
  });
  const shown = findDemoApplication(selected, kind) ?? applications[0];
  return <div className="grid items-start gap-5 lg:grid-cols-[minmax(16rem,20rem)_minmax(0,1fr)]">
    <section className="glass space-y-4 rounded-xl p-4">
      <h2 className="text-lg font-semibold">{ru ? "Очередь заявок" : "Application queue"}</h2>
      <label className="block text-sm">{ru ? "Поиск по заявке" : "Find application"}
        <input type="search" className={field} value={search} maxLength={100} onChange={event => setSearch(event.target.value)} />
      </label>
      <label className="block text-sm">{ru ? "Статус" : "Status"}
        <select className={field} value={filter} onChange={event => setFilter(event.target.value as typeof filter)}>
          <option value="all">{ru ? "Все заявки" : "All applications"}</option>
          {applicationStatuses.map(value => <option key={value} value={value}>{statusText[value][lang]}</option>)}
        </select>
      </label>
      <ul className="space-y-2">
        {applications.map(item => <li key={item.id}>
          <Link href={`${href(reviewPath(kind, item.id), lang)}#application-review`} aria-current={item.id === shown?.id ? "true" : undefined}
            className={`block rounded-lg border p-3 text-sm ${item.id === shown?.id ? "border-brand bg-paper" : "border-rule hover:border-brand"}`}>
            <span className="block font-medium">{item.title[lang]}</span>
            <span className="mt-1 block text-xs text-ink-soft">{item.id} · {statusText[summaries.get(item.id)?.status ?? "queued"][lang]}</span>
          </Link>
        </li>)}
      </ul>
      {!applications.length && <p role="status" className="text-sm text-ink-soft">{ru ? "Заявок по фильтру нет." : "No applications match these filters."}</p>}
    </section>
    {shown && <ReviewDetail key={shown.id} application={shown} lang={lang} token={token} saved={event => {
      setCurrent(previous => [...(previous ?? []).filter(item => item.application_id !== event.application_id), event]);
    }} stale={() => setRevision(value => value + 1)} />}
  </div>;
}

function ReviewDetail({ application, lang, token, saved, stale }: {
  application: Application; lang: Lang; token: string; saved(event: ReviewEvent): void; stale(): void;
}) {
  const ru = lang === "ru";
  const [data, setData] = useState<HistoryPage>();
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [older, setOlder] = useState(false);
  const [chosenAction, setChosenAction] = useState<ReviewAction>();
  const [chosenReason, setChosenReason] = useState<ReviewReason>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const pending = useRef<{ key: string; id: string } | undefined>(undefined);
  const query = `?${new URLSearchParams({ application: application.id })}`;
  const latest = data?.events[0];
  const progress = latest ?? initialReview;
  const workflow = data?.workflow ?? defaultReviewWorkflow(application.kind);
  const checksByStep = new Map(applicationChecks(application, progress.evidence_received).map(check => [check.step, check]));
  const checks = workflow.steps.flatMap(step => checksByStep.get(step) ?? []);
  const currentStep = nextWorkflowStep(workflow, progress);
  const actions = availableReviewActions(application, progress, workflow);
  const action = chosenAction && actions.includes(chosenAction) ? chosenAction : actions[0];
  const reasons: readonly ReviewReason[] = action ? actionReasons[action] : [];
  const reason = chosenReason && reasons.includes(chosenReason) ? chosenReason : reasons.length === 1 ? reasons[0] : undefined;

  useEffect(() => {
    const controller = new AbortController();
    void request<HistoryPage>(token, query, undefined, controller.signal).then(value => {
      if (!controller.signal.aborted) setData(value);
    }).catch(() => {
      if (!controller.signal.aborted) setError(ru ? "Не удалось загрузить заявку." : "Could not load the application.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [query, reload, ru, token]);

  function refresh() { setLoading(true); setReload(value => value + 1); }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!action || !reason || !data || loading || busy || older) return;
    setError(""); setMessage(""); setBusy(true);
    const body = { application: application.id, expected: latest?.revision ?? 0, action, reason,
      workflowVersion: workflow.version, step: action === "confirm_step" ? currentStep : undefined };
    const key = JSON.stringify(body);
    const retry = pending.current?.key === key;
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
    try {
      const result = await request<{ event: ReviewEvent }>(token, "", { ...body, id: pending.current.id });
      setData(previous => previous && { ...previous, events: [result.event, ...previous.events.filter(item => item.id !== result.event.id)] });
      saved(result.event);
      pending.current = undefined;
      setChosenAction(undefined); setChosenReason(undefined);
      setMessage(ru ? "Решение сохранено." : "Decision saved.");
      if (retry) { refresh(); stale(); }
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : "";
      if (code === "conflict" || code === "invalid_transition") {
        setError(ru ? "Заявка обновилась. Сверьте статус и повторите действие." : "The application changed. Review its status and try again.");
        refresh(); stale();
      } else setError(ru ? "Не удалось сохранить решение. Попробуйте ещё раз." : "Could not save the decision. Try again.");
    } finally { setBusy(false); }
  }

  async function loadOlder() {
    const before = data?.events.at(-1)?.revision;
    if (!before || older || busy || loading) return;
    setOlder(true); setError("");
    try {
      const page = await request<HistoryPage>(token, `${query}&before=${before}`);
      setData(previous => previous && { ...previous, events: [...previous.events, ...page.events], more: page.more });
    } catch { setError(ru ? "Не удалось загрузить журнал." : "Could not load the decision history."); }
    finally { setOlder(false); }
  }

  return <article id="application-review" className="glass min-w-0 scroll-mt-24 space-y-5 rounded-xl p-5">
    <div>
      <h2 className="text-xl font-semibold">{application.title[lang]}</h2>
      <p className="mt-1 font-mono text-xs text-ink-soft">{application.id}</p>
      {data && <p className="mt-2 text-sm font-medium" role="status">{statusText[progress.status][lang]}</p>}
    </div>
    {application.kind === "kyc" && <DemoListMatches key={application.id} application={application.id} token={token} lang={lang} />}
    {loading && <p role="status" className="text-sm text-ink-soft">{ru ? "Загружаем заявку…" : "Loading application…"}</p>}
    {data && <>
      <section>
        <h3 className="font-semibold">{ru ? "Сведения для проверки" : "Evidence to review"}</h3>
        <p className="mt-1 text-sm text-ink-soft">
          {workflow.version ? (ru ? `Маршрут · версия ${workflow.version}` : `Workflow · version ${workflow.version}`)
            : (ru ? "Стандартный маршрут" : "Default workflow")}
        </p>
        <ol className="mt-2 divide-y divide-rule" aria-label={ru ? "Этапы заявки" : "Application steps"}>
          {checks.map(check => <li key={check.step} className="grid gap-1 py-2 text-sm sm:grid-cols-[1fr_auto]">
            <span>{workflowStepText[check.step][lang]}
              {progress.confirmed_steps?.includes(check.step) && <small className="ml-2 text-brand">{ru ? "Подтверждён" : "Confirmed"}</small>}
              {currentStep === check.step && (progress.status === "reviewing" || progress.status === "waiting") &&
                <small className="ml-2 text-brand">{ru ? "Текущий этап" : "Current step"}</small>}
            </span>
            <span className={check.state === "pass" ? "text-ink-soft" : "text-warn"}>{checkText[check.state][lang]}</span>
            <span className="break-words font-mono text-xs text-ink-soft">{check.evidence}</span>
          </li>)}
        </ol>
      </section>
      <form className="space-y-3 border-t border-rule pt-4" onSubmit={submit}>
        <h3 className="font-semibold">{ru ? "Решение аналитика" : "Analyst decision"}</h3>
        <fieldset className="grid gap-3 sm:grid-cols-2" disabled={busy || loading || older}>
          <label className="text-sm">{ru ? "Действие" : "Action"}
            <select className={field} value={action ?? ""} onChange={event => {
              setChosenAction(event.target.value as ReviewAction); setChosenReason(undefined);
            }}>
              {actions.map(value => <option key={value} value={value}>{actionText[value][lang]}</option>)}
            </select>
          </label>
          <label className="text-sm">{ru ? "Основание" : "Reason"}
            <select required className={field} value={reason ?? ""} onChange={event => {
              setChosenReason(event.target.value ? event.target.value as ReviewReason : undefined);
            }}>
              {reasons.length > 1 && <option value="">{ru ? "Выберите основание" : "Select a reason"}</option>}
              {reasons.map(value => <option key={value} value={value}>{reasonText[value][lang]}</option>)}
            </select>
          </label>
          <button type="submit" disabled={!action || !reason} className={`${button} w-fit bg-brand text-brand-ink`}>
            {ru ? "Записать решение" : "Record decision"}
          </button>
        </fieldset>
      </form>
      {message && <p role="status" className="text-sm">{message}</p>}
      <section className="space-y-2 border-t border-rule pt-4">
        <h3 className="font-semibold">{ru ? "Журнал решений" : "Decision history"}</h3>
        {!data.events.length && <p className="text-sm text-ink-soft">{ru ? "Решений пока нет." : "No decisions yet."}</p>}
        <ol className="divide-y divide-rule">
          {data.events.map(item => <li key={item.id} className="space-y-1 py-2 text-sm">
            <p className="font-medium">{statusText[item.status][lang]} · {reasonText[item.reason][lang]}{item.step_id && ` · ${workflowStepText[item.step_id][lang]}`}</p>
            <p className="text-ink-soft">{fmtDateTime(item.reviewed_at, lang, true)} UTC</p>
          </li>)}
        </ol>
        {data.more && <button type="button" className={button} disabled={older || loading || busy} onClick={() => void loadOlder()}>
          {ru ? "Прежние решения" : "Earlier decisions"}
        </button>}
      </section>
    </>}
    {error && <p role="alert" className="text-sm text-warn">{error}</p>}
    {!data && !loading && <button type="button" className={button} onClick={refresh}>{ru ? "Загрузить снова" : "Load again"}</button>}
  </article>;
}
