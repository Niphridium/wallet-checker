import { z } from "zod";
import { parseAssistantLocation } from "@/lib/cases/assistant-location";
import { caseBody, caseRequest, caseResponse } from "@/lib/cases/server";
import { storageClient } from "@/lib/storage/server";

type Context = { params: Promise<{ id: string }> };
const term = z.string().trim().min(1).max(100);
const record = z.object({
  requestId: z.uuid(),
  question: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("overview") }),
    z.object({ kind: z.literal("risk"), address: term }),
    z.object({ kind: z.literal("coverage"), address: term }),
    z.object({ kind: z.literal("transfer"), lookup: term, direction: z.enum(["all", "incoming", "outgoing"]) }),
    z.object({ kind: z.literal("path"), from: term, to: term }),
  ]),
});

export async function GET(request: Request, { params }: Context) {
  return caseRequest(request, async owner => {
    const query = new URL(request.url).searchParams;
    const location = parseAssistantLocation((await params).id, query.get("version"), query.get("thread"));
    const before = query.get("before");
    if (!location || (before !== null && (!/^[1-9]\d{0,18}$/.test(before) || BigInt(before) > BigInt("9223372036854775807")))) return caseResponse({ error: "invalid_case" }, 400);
    const { data, error } = await storageClient().rpc(location.thread ? "list_wallet_thread_questions" : "list_wallet_assistant_questions", {
      ...(location.thread && { p_thread: location.thread }),
      p_owner: owner, p_case: location.id, p_version: location.version, p_before: before,
    });
    if (error || !Array.isArray(data)) throw new Error("Question history unavailable");
    return caseResponse({ rows: data.slice(0, 20), next: data.length > 20 ? data[19].seq : null });
  });
}

export async function POST(request: Request, { params }: Context) {
  return caseRequest(request, async owner => {
    const query = new URL(request.url).searchParams;
    const location = parseAssistantLocation((await params).id, query.get("version"), query.get("thread"));
    const input = record.safeParse(await caseBody(request));
    if (!location || !input.success) return caseResponse({ error: "invalid_question" }, 400);
    const { data, error } = await storageClient().rpc(location.thread ? "record_wallet_thread_question" : "record_wallet_assistant_question", {
      ...(location.thread && { p_thread: location.thread }),
      p_owner: owner, p_case: location.id, p_version: location.version, p_request: input.data.requestId, p_question: input.data.question,
    });
    if (error) throw error;
    if (data === "not_found") return caseResponse({ error: "not_found" }, 404);
    if (data === "archived") return caseResponse({ error: "archived" }, 409);
    if (data === "conflict") return caseResponse({ error: "conflict" }, 409);
    return data === "saved" ? caseResponse({ saved: true }) : caseResponse({ error: "unavailable" }, 503);
  });
}
