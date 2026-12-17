"use client";

import { useEffect, useState } from "react";
import { ownerFetch } from "@/lib/api/client";
import { browserStorage } from "@/lib/storage/browser";

/**
 * The count at «Relay» on the capsule and the dock (layout of 17.12, «Карта»; 01-core-cases.md, «Счётчик»): open high tasks
 * not started, overdue tasks and open notices. It reads api/tasks?count=badge on sign-in, every minute while the tab is visible
 * and on the window event `tasks-changed`. undefined — signed out or loading; null — the count is unavailable.
 */
export function useInboxCount(url: string | undefined, publicKey: string | undefined) {
  const [count, setCount] = useState<number | null>();
  useEffect(() => {
    if (!url || !publicKey) return;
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
  return count;
}
