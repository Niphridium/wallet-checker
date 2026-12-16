import { z } from "zod";
import { ownerActionRoute, ownerRoute, parseJsonText, privateJson } from "@/lib/api/owner-route";
import { storageClient } from "@/lib/storage/server";
import { PRIORITIES } from "@/core/codes";
import { TASK_KINDS, TASK_STATES } from "@/core/tasks/model";
import { inboxBadge, legacyAlerts, listTasks, signalTask } from "@/core/tasks/server";

/**
 * «Входящие» (01-core-cases.md, «Маршруты ядра»). GET: a page of 30 tasks, newest first, by state, kind, priority, case or
 * source, continued below `cursor`; `count=badge` is the number of the top bar; `signal=<id>` finds the task of a signal a
 * case cites, or the radar signal from before the move with that id. POST: the owner's own task. The SQL functions check
 * the owner, the limits and the space and write the journal row.
 */
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const list = z.strictObject({
  state: z.enum(TASK_STATES).optional(), kind: z.enum(TASK_KINDS).optional(), priority: z.enum(PRIORITIES).optional(),
  case: z.uuid().optional(), source: z.literal("monitor").optional(),
  cursor: z.string().max(80).transform(value => value.split("~")).pipe(z.tuple([z.string().regex(STAMP), z.uuid()])).optional(),
});
const todo = z.strictObject({
  title: z.string().max(1000),
  dueAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z$/).optional(),
  caseId: z.uuid().optional(),
});

export async function GET(request: Request) {
  return ownerRoute(request, "/api/tasks", async owner => {
    const query = new URL(request.url).searchParams;
    if (query.get("count") === "badge" && query.size === 1) return privateJson({ badge: await inboxBadge(owner) });
    if (query.has("signal")) {
      const signal = z.uuid().safeParse(query.get("signal"));
      if (!signal.success || query.size !== 1) return privateJson({ error: "invalid_task" }, 400);
      const task = await signalTask(owner, signal.data);
      if (task) return privateJson({ task });
      // A radar signal from before the move that became no signal (ADR-047): its journal row, read-only.
      const [legacy] = await legacyAlerts(owner, { alert: signal.data });
      return legacy ? privateJson({ legacy }) : privateJson({ error: "not_found" }, 404);
    }
    const input = list.safeParse(Object.fromEntries(query));
    if (!input.success || [...query.keys()].length !== new Set(query.keys()).size) return privateJson({ error: "invalid_task" }, 400);
    const { state, kind, priority, case: caseId, source, cursor } = input.data;
    return privateJson(await listTasks(owner, { state, kind, priority, caseId, source, before: cursor && { at: cursor[0], id: cursor[1] } }));
  });
}

function parse(text: string) {
  const body = todo.safeParse(parseJsonText(text, 2_000));
  return body.success ? { action: "open", ...body.data } : privateJson({ error: "invalid_task" }, 400);
}

export async function POST(request: Request) {
  return ownerActionRoute(request, "/api/tasks", 8_000, parse, async (owner, input) => {
    const { data, error } = await storageClient().rpc("open_todo", {
      p_owner: owner, p_title: input.title, p_due: input.dueAt ?? null, p_case: input.caseId ?? null,
    });
    if (error) throw error;
    const result = (data as { result: string; task_id?: string }).result;
    if (result === "saved") return privateJson({ id: (data as { task_id: string }).task_id });
    if (result === "invalid_title" || result === "invalid_due") return privateJson({ error: result }, 400);
    if (result === "not_found") return privateJson({ error: "not_found" }, 404);
    if (result === "todo_limit") return privateJson({ error: "todo_limit" }, 409);
    // The part «signals» or the 400 MiB mark is reached (C-39): a clear refusal; changing tasks still works.
    if (result === "space") return privateJson({ error: "signals_storage_limit" }, 409);
    return privateJson({ error: "unavailable" }, 503);
  });
}
