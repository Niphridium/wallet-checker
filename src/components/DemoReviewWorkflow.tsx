"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import type { ReviewKind } from "@/lib/onboarding/demo-review";
import { workflowStepText, type ReviewWorkflow, type WorkflowStep } from "@/lib/onboarding/review-workflow";
import { useBrowserSession } from "@/lib/storage/use-session";

const api = "/api/review/workflow";
const button = "inline-flex min-h-10 items-center rounded-lg border border-rule px-3 py-2 text-sm font-medium enabled:hover:border-brand disabled:opacity-50";

async function loadVersions(kind: ReviewKind, token: string, signal?: AbortSignal) {
  const response = await fetch(`${api}?kind=${kind}`, { cache: "no-store", headers: { Authorization: `Bearer ${token}` }, signal });
  if (!response.ok) throw new Error("unavailable");
  const { versions }: { versions: ReviewWorkflow[] } = await response.json();
  return versions;
}

export function DemoReviewWorkflow({ kind, lang, url, publicKey }: { kind: ReviewKind; lang: Lang; url: string; publicKey: string }) {
  const session = useBrowserSession(url, publicKey);
  const ru = lang === "ru";
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    const query = new URLSearchParams({ next: href(`/review/${kind}/workflow`, lang) });
    return <Link className={button} href={`${href("/account", lang)}?${query}`}>{ru ? "Войти через кабинет" : "Sign in through your account"}</Link>;
  }
  return <WorkflowEditor key={`${session.user.id}:${kind}`} kind={kind} lang={lang} token={session.access_token} />;
}

function WorkflowEditor({ kind, lang, token }: { kind: ReviewKind; lang: Lang; token: string }) {
  const ru = lang === "ru";
  const [versions, setVersions] = useState<ReviewWorkflow[]>();
  const [draft, setDraft] = useState<readonly WorkflowStep[]>();
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const pending = useRef<{ key: string; id: string } | undefined>(undefined);
  const latest = versions?.[0];

  useEffect(() => {
    const controller = new AbortController();
    void loadVersions(kind, token, controller.signal).then(result => {
      if (!controller.signal.aborted) { setVersions(result); setLoadFailed(false); }
    }).catch(() => {
      if (!controller.signal.aborted) setLoadFailed(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [attempt, kind, token]);

  function refresh() {
    setLoading(true);
    setLoadFailed(false);
    setAttempt(value => value + 1);
  }

  const steps = draft ?? latest?.steps ?? [];
  const changed = Boolean(latest && (!latest.version || steps.some((step, index) => step !== latest.steps[index])));
  function move(from: number, offset: number, control: HTMLButtonElement) {
    const reordered = [...steps];
    const to = from + offset;
    [reordered[from], reordered[to]] = [reordered[to], reordered[from]];
    setDraft(reordered);
    setNotice("");
    if (to === 0 || to === reordered.length - 1) {
      // The active arrow is about to become disabled after a move to the boundary.
      const controls = control.parentElement?.querySelectorAll("button");
      controls?.[offset < 0 ? 1 : 0]?.focus();
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!latest || !changed || busy || loading || loadFailed) return;
    setBusy(true); setNotice(""); setError("");
    const body = { kind, expected: latest.version, steps };
    const key = JSON.stringify(body);
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
    try {
      const response = await fetch(api, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, id: pending.current.id }),
      });
      if (response.status === 409) {
        setDraft(steps);
        setError(ru ? "Открылась более свежая версия. Сверьте порядок и сохраните снова." : "A newer version is available. Review the step order and save again.");
        refresh();
        return;
      }
      if (!response.ok) throw new Error("unavailable");
      const { version }: { version: number } = await response.json();
      setVersions(await loadVersions(kind, token));
      setDraft(undefined);
      pending.current = undefined;
      setNotice(ru ? `Версия ${version} сохранена.` : `Version ${version} saved.`);
    } catch {
      setError(ru ? "Сохранение не подтверждено. Можно повторить." : "The save could not be confirmed. You can retry.");
    } finally { setBusy(false); }
  }

  return <div className="space-y-4">
    <p className="text-sm text-ink-soft">
      {ru ? "Новые заявки получают маршрут, действующий в момент начала проверки. Этапы сохранённого маршрута подтверждаются по порядку."
        : "New applications use the workflow in effect when review starts. Confirm the steps of a saved workflow in order."}
    </p>
    {loading && <p role="status" className="text-sm">{ru ? "Загружаем маршрут…" : "Loading workflow…"}</p>}
    {loadFailed && <button className={button} type="button" onClick={refresh}>{ru ? "Загрузить снова" : "Load again"}</button>}
    {latest && <form className="glass space-y-4 rounded-xl p-4 sm:p-5" onSubmit={save}>
      <h2 className="text-lg font-semibold">{latest.version ? (ru ? `Текущая версия ${latest.version}` : `Current version ${latest.version}`)
        : (ru ? "Стандартный маршрут" : "Default workflow")}</h2>
      <ol aria-label={ru ? "Порядок этапов" : "Step order"} className="divide-y divide-rule">
        {steps.map((step, index) => {
          const label = workflowStepText[step][lang];
          return <li key={step} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="text-sm"><span className="mr-2 tabular-nums text-ink-soft">{index + 1}.</span>{label}</span>
            <div className="flex gap-2">
              <button type="button" className={button} disabled={busy || loading || index === 0} aria-label={ru ? `Поднять: ${label}` : `Move up: ${label}`} onClick={event => move(index, -1, event.currentTarget)}>↑</button>
              <button type="button" className={button} disabled={busy || loading || index === steps.length - 1} aria-label={ru ? `Опустить: ${label}` : `Move down: ${label}`} onClick={event => move(index, 1, event.currentTarget)}>↓</button>
            </div>
          </li>;
        })}
      </ol>
      <button type="submit" className={`${button} bg-brand text-brand-ink`} disabled={!changed || busy || loading || loadFailed}>
        {busy ? (ru ? "Сохраняем…" : "Saving…") : (ru ? "Сохранить версию" : "Save version")}
      </button>
    </form>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {error && <p role="alert" className="text-sm text-warn">{error}</p>}
    {versions && versions.length > 1 && <section className="glass rounded-xl p-4 sm:p-5">
      <h2 className="text-lg font-semibold">{ru ? "Предыдущие версии" : "Earlier versions"}</h2>
      <ul className="divide-y divide-rule">
        {versions.slice(1).map(version => <li key={version.version} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
          <div className="space-y-1">
            <p className="font-medium">{ru ? "Версия" : "Version"} {version.version}{version.created_at && ` · ${fmtDateTime(version.created_at, lang)} UTC`}</p>
            <p className="text-ink-soft">{version.steps.map(step => workflowStepText[step][lang]).join(" → ")}</p>
          </div>
          <button type="button" className={button} disabled={busy || loading} onClick={() => {
            setDraft(version.steps); setNotice(""); setError("");
          }}>{ru ? "Взять этот порядок" : "Use this order"}</button>
        </li>)}
      </ul>
    </section>}
  </div>;
}
