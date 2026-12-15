import { z } from "zod";
import { parseAssistantLocation } from "@/lib/cases/assistant-location";
import { caseBody, caseRequest, caseResponse } from "@/lib/cases/server";
import { storageClient } from "@/lib/storage/server";

type Context = { params: Promise<{ id: string }> };
const title = z.string().trim().min(1).max(100);
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), id: z.uuid(), title }),
  z.object({ action: z.literal("rename"), id: z.uuid(), revision: z.int().positive(), title }),
  z.object({ action: z.literal("archive"), id: z.uuid(), revision: z.int().positive(), archived: z.boolean() }),
]);

export async function GET(request: Request, { params }: Context) {
  return caseRequest(request, async owner => {
    const location = parseAssistantLocation((await params).id, new URL(request.url).searchParams.get("version"));
    if (!location) return caseResponse({ error: "invalid_case" }, 400);
    const { data, error } = await storageClient().rpc("list_wallet_assistant_threads", {
      p_owner: owner, p_case: location.id, p_version: location.version,
    });
    if (error || !Array.isArray(data)) throw new Error("Thread list unavailable");
    return caseResponse({ threads: data });
  });
}

export async function POST(request: Request, { params }: Context) {
  return caseRequest(request, async owner => {
    const location = parseAssistantLocation((await params).id, new URL(request.url).searchParams.get("version"));
    const parsed = command.safeParse(await caseBody(request));
    if (!location || !parsed.success) return caseResponse({ error: "invalid_thread" }, 400);
    const input = parsed.data;
    const { data, error } = await storageClient().rpc("edit_wallet_assistant_thread", {
      p_owner: owner, p_case: location.id, p_version: location.version, p_thread: input.id,
      p_revision: input.action === "create" ? 0 : input.revision,
      p_title: input.action === "archive" ? null : input.title,
      p_archived: input.action === "archive" ? input.archived : null,
    });
    if (error) throw error;
    if (data === "not_found") return caseResponse({ error: "not_found" }, 404);
    if (data === "conflict") return caseResponse({ error: "conflict" }, 409);
    return data === "saved" ? caseResponse({ saved: true }) : caseResponse({ error: "unavailable" }, 503);
  });
}
