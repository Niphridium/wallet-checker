"use client";

import { useEffect, useState } from "react";
import { ButtonLink } from "@/components/ui/Button";
import { SignInPrompt } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { taskError, taskPath, type TaskState } from "@/core/tasks/model";
import { TaskList, taskListPath } from "@/core/tasks/TaskList";
import { ownerJson } from "@/lib/api/client";
import { href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { TaskScreen } from "./TaskScreen";

/**
 * «Входящие» (05-app.md, Relay): the list of tasks with tabs by state, one task (`?task=`), or the task of a signal a
 * case cites (`?signal=`).
 */
export function Inbox({ lang, url, publicKey, state, task, signal, fromRadar = false }: {
  lang: Lang; url: string; publicKey: string; state: TaskState; task?: string; signal?: string; fromRadar?: boolean;
}) {
  const ru = lang === "ru";
  const session = useBrowserSession(url, publicKey);
  const title = ru ? "Входящие" : "Inbox";
  if (session === undefined) return <><PageHeader title={title} /><p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p></>;
  if (!session) return <><PageHeader title={title} />
    <SignInPrompt lang={lang} what={title} next={task ? taskPath(task, fromRadar) : signal ? `/inbox?signal=${signal}` : taskListPath("inbox", state)} /></>;
  if (task) return <TaskScreen key={`${session.user.id}:${task}`} id={task} token={session.access_token} lang={lang} fromRadar={fromRadar} />;
  if (signal) return <SignalTask key={`${session.user.id}:${signal}`} signal={signal} token={session.access_token} lang={lang} />;
  return <>
    <PageHeader title={title} purpose={ru ? "Сигналы радара, собранные по кошельку, ситуации рынка по паре и дню, ваши задачи и уведомления сайта. Счётчик в верхней полосе — то, что ждёт вас сейчас."
      : "Radar signals grouped by wallet, market situations by pair and day, your own tasks and the site's notices. The counter in the top bar is what waits for you now."} />
    <TaskList key={session.user.id} lang={lang} token={session.access_token} view="inbox" state={state} />
  </>;
}

/** A case cites a signal by its id; the signal belongs to one task, which opens here. */
function SignalTask({ signal, token, lang }: { signal: string; token: string; lang: Lang }) {
  const ru = lang === "ru";
  const [found, setFound] = useState<{ task: string | null; error?: string }>();
  useEffect(() => {
    let live = true;
    ownerJson<{ task: string }>(`/api/tasks?signal=${signal}`, token).then(answer => { if (live) setFound({ task: answer.task }); },
      reason => { if (live) setFound({ task: null, error: reason instanceof Error ? reason.message : "unavailable" }); });
    return () => { live = false; };
  }, [signal, token]);
  if (found?.task) return <TaskScreen id={found.task} token={token} lang={lang} />;
  return <>
    <PageHeader title={ru ? "Сигнал" : "Signal"} back={{ href: href("/inbox", lang), label: ru ? "Входящие" : "Inbox" }} />
    <div aria-live="polite">
      {!found ? <p className="text-ink-soft">{ru ? "Ищем задачу сигнала…" : "Finding the signal's task…"}</p>
        : <Notice kind="warn" action={<ButtonLink size="sm" href={href("/inbox", lang)}>{ru ? "Во «Входящие»" : "To the inbox"}</ButtonLink>}>
          {found.error === "not_found" ? (ru ? "Сигнал не найден среди ваших. Сигналы радара до переноса без роста риска задачами не стали."
            : "The signal is not among yours. Radar signals from before the move without a rise of risk did not become tasks.") : taskError(found.error ?? "", ru)}
        </Notice>}
    </div>
  </>;
}
