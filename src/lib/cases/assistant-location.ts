import { z } from "@/lib/zod";

export type AssistantLocation = { id: string; version: number; thread?: string };
export type AssistantThread = { id: string; title: string; revision: number; archived: boolean };

export function parseAssistantLocation(id: string | null, version: string | null, thread: string | null = null): AssistantLocation | undefined {
  if (!id || !z.uuid().safeParse(id).success || !version || !/^[1-9]\d{0,9}$/.test(version) || Number(version) > 2147483647) return undefined;
  if (thread !== null && !parseThreadId(thread)) return undefined;
  return { id, version: Number(version), ...(thread && { thread }) };
}

export function parseThreadId(value: unknown): string | undefined {
  return z.uuid().safeParse(value).data;
}

export function caseVersionPath(id: string, version: number, thread?: string) {
  const params = new URLSearchParams({ version: String(version) });
  if (thread) params.set("thread", thread);
  return `/cases/${id}?${params}`;
}

export function assistantPath(selection?: AssistantLocation, archived = false) {
  const params = new URLSearchParams();
  if (selection) {
    params.set("case", selection.id);
    params.set("version", String(selection.version));
    if (selection.thread) params.set("thread", selection.thread);
  }
  if (archived) params.set("archived", "1");
  return "/assistant" + (params.size ? "?" + params : "");
}
