"use client";

import Link from "next/link";
import { Inbox } from "lucide-react";
import { useEffect, useState } from "react";
import { ownerFetch } from "@/lib/api/client";
import { href, type Lang } from "@/lib/i18n";
import { browserStorage } from "@/lib/storage/browser";

/**
 * The counter of the top bar (05-app.md, «Входящие»; 01-core-cases.md, «Счётчик»): open high tasks not started, overdue
 * tasks and open notices. It reads api/tasks?count=badge on sign-in, every minute while the tab is visible and on the
 * window event `tasks-changed`.
 */
export function InboxBadge({ url, publicKey, lang }: { url: string; publicKey: string; lang: Lang }) {
  const [count, setCount] = useState<number | null>();
  useEffect(() => {
    let token = "";
    let pending: AbortController | undefined;
    async function refresh() {
      if (!token || document.hidden) return;
      pending?.abort();
      const controller = pending = new AbortController();
      try {
        const response = await ownerFetch("/api/tasks?count=badge", token, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const { badge } = await response.json();
        if (!Number.isSafeInteger(badge) || badge < 0) throw new Error();
        if (!controller.signal.aborted) setCount(badge);
      } catch {
        if (!controller.signal.aborted) setCount(null);
      }
    }
    const { data } = browserStorage(url, publicKey).auth.onAuthStateChange((_, session) => {
      const next = session?.access_token ?? "";
      if (token === next) return;
      pending?.abort();
      token = next;
      setCount(undefined);
      void refresh();
    });
    window.addEventListener("tasks-changed", refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      pending?.abort();
      data.subscription.unsubscribe();
      window.clearInterval(timer);
      window.removeEventListener("tasks-changed", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [url, publicKey]);
  if (count === undefined) return <span aria-hidden className="size-11 shrink-0" />;
  const ru = lang === "ru";
  const label = count === null ? (ru ? "Входящие · счётчик недоступен" : "Inbox · count unavailable")
    : (ru ? "Входящие · требуют внимания: " : "Inbox · need attention: ") + count;
  return <Link href={href("/inbox", lang)} aria-label={label} title={label}
    className="relative grid size-11 shrink-0 place-items-center rounded border border-control text-ink-soft transition-colors duration-150 hover:border-ink hover:bg-surface-2 hover:text-ink">
    <Inbox size={19} aria-hidden />
    {count !== 0 && <span aria-hidden className="absolute -right-1 -top-1 min-w-5 rounded-full bg-brand px-1 text-center text-xs font-bold leading-5 text-brand-ink tabular-nums">
      {count === null ? "?" : count > 99 ? "99+" : count}
    </span>}
  </Link>;
}
