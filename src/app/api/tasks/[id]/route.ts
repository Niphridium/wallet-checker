import { z } from "zod";
import { ownerActionRoute, ownerRoute, parseJsonText, privateJson } from "@/lib/api/owner-route";
import { storageClient } from "@/lib/storage/server";
import { DISPOSITIONS, PRIORITIES, reasonFits } from "@/core/codes";
import { COMMENT_MAX } from "@/core/tasks/model";
import { readTask, taskCaseDocument } from "@/core/tasks/server";

/**
 * One task (01-core-cases.md, «Задачи»; ADR-002). GET: the task, up to 150 of its signals and its journal rows. POST: one action
 * with the revision the page read; a stale one changes nothing (409, core test 18). The SQL function of each action checks the
 * owner, the state and the fields and writes one journal row in the same transaction; opening a case writes two (the case's
 * first version and the task). The answer is the task as it is now, or the new case.
 */
const rev = z.int().min(0).max(2_147_483_647);
const reason = z.string().max(8000).transform(text => text.trim()).refine(reasonFits);
const input = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("start"), rev }),
  z.strictObject({ action: z.literal("release"), rev }),
  z.strictObject({ action: z.literal("acknowledge"), rev }),
  // Every code reaches the database, so a suspicion gets its own answer: it is closed in a case (needs_case).
  z.strictObject({ action: z.literal("close"), rev, disposition: z.enum(DISPOSITIONS), reason }),
  z.strictObject({ action: z.literal("reopen"), rev, reason }),
  z.strictObject({ action: z.literal("priority"), rev, priority: z.enum(PRIORITIES) }),
  z.strictObject({ action: z.literal("due"), rev, dueAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z$/) }),
  z.strictObject({ action: z.literal("comment"), text: z.string().max(COMMENT_MAX * 4) }),
  z.strictObject({ action: z.literal("attach_case"), rev, caseId: z.uuid() }),
  // The browser names the new case once per attempt, so a repeated request finds it instead of opening a second one.
  z.strictObject({ action: z.literal("open_case"), rev, caseId: z.uuid(), lang: z.enum(["ru", "en"]) }),
]);
type Input = z.infer<typeof input>;

/** Answers the owner can act on: a bad field (400), the state of the task (409), the day's comments (429). */
const INVALID = new Set(["invalid_action", "invalid_reason", "invalid_disposition", "invalid_priority", "invalid_due", "invalid_comment"]);
const REFUSED = new Set(["invalid_transition", "needs_case", "group_open"]);

/** One SQL function of a task; a database refusal with a code (WC413, WC415, WC429) is answered by the wrapper. */
async function rpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await storageClient().rpc(name, args);
  if (error) throw error;
  return data as unknown;
}

function parse(text: string): Input | Response {
  const body = input.safeParse(parseJsonText(text, 10_000));
  return body.success ? body.data : privateJson({ error: "invalid_task" }, 400);
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return ownerRoute(request, "/api/tasks/[id]", async owner => {
    const id = z.uuid().safeParse((await params).id);
    const view = id.success ? await readTask(owner, id.data) : null;
    return view ? privateJson(view) : privateJson({ error: "not_found" }, 404);
  });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return ownerActionRoute(request, "/api/tasks/[id]", 40_000, parse, async (owner, body) => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) return privateJson({ error: "not_found" }, 404);
    const task = id.data;
    let result: unknown;
    if (body.action === "comment") {
      result = await rpc("task_comment", { p_owner: owner, p_task: task, p_text: body.text });
    } else if (body.action === "attach_case") {
      result = await rpc("task_link_case", { p_owner: owner, p_task: task, p_rev: body.rev, p_case: body.caseId });
    } else if (body.action === "open_case") {
      const view = await readTask(owner, task);
      if (!view) return privateJson({ error: "not_found" }, 404);
      const document = await taskCaseDocument(owner, view, body.lang);
      result = await rpc("task_open_case", { p_owner: owner, p_task: task, p_rev: body.rev, p_case: body.caseId, p_document: document });
      if (result === "saved") return privateJson({ caseId: body.caseId });
    } else {
      const { action, rev: expected, ...detail } = body;
      result = await rpc("task_transition", { p_owner: owner, p_task: task, p_rev: expected, p_action: action, p_detail: detail });
    }
    if (result === "not_found") return privateJson({ error: "not_found" }, 404);
    // A stale revision: the task changed in another tab since this page read it (core test 18).
    if (result === "conflict") return privateJson({ error: "task_changed" }, 409);
    if (typeof result === "string" && INVALID.has(result)) return privateJson({ error: result }, 400);
    if (typeof result === "string" && REFUSED.has(result)) return privateJson({ error: result }, 409);
    if (result === "comment_limit") return privateJson({ error: "comment_limit" }, 429);
    if (result !== "saved") return privateJson({ error: "unavailable" }, 503);
    const view = await readTask(owner, task);
    return view ? privateJson(view) : privateJson({ error: "unavailable" }, 503);
  });
}
