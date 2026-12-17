import type { TaskState } from "./model";

/**
 * Addresses of «Входящие» (01-core-cases.md, «Маршруты ядра»): the list by state, filtered by where a task came from — the
 * radar, the market or the owner's own (a closed list; anything else shows every task) — and one task open beside it.
 * Plain functions, so the server pages and the sign-in's `next` use them too.
 */
export const INBOX_SOURCES = ["radar", "market", "task"] as const;
export type InboxSource = (typeof INBOX_SOURCES)[number];

export function inboxPath({ state = "open", source, task }: { state?: TaskState; source?: InboxSource; task?: string }) {
  const query = new URLSearchParams();
  if (state !== "open") query.set("state", state);
  if (source) query.set("source", source);
  if (task) query.set("task", task);
  return `/inbox${query.size ? `?${query}` : ""}`;
}
