import { z } from "zod";
import { ownerRoute, privateJson } from "@/lib/api/owner-route";
import { readTransactionSnapshot, saveTransactionSnapshot, verifyTransactionSaveKey } from "@/lib/transactions/snapshots";

const saveInput = z.object({
  id: z.uuid(), observedAt: z.iso.datetime(),
  signature: z.string().regex(/^[a-f0-9]{64}$/), result: z.unknown(),
});
const maxBodyBytes = 3 * 1024 * 1024;

export async function GET(request: Request) {
  return ownerRoute(request, "/api/transaction-analysis/saved", async owner => {
    const id = z.uuid().safeParse(new URL(request.url).searchParams.get("id"));
    if (!id.success) return privateJson({ error: "not_found" }, 404);
    const snapshot = await readTransactionSnapshot(owner, id.data);
    return snapshot ? privateJson({ snapshot }) : privateJson({ error: "not_found" }, 404);
  });
}

export async function POST(request: Request) {
  return ownerRoute(request, "/api/transaction-analysis/saved", async owner => {
    if (Number(request.headers.get("Content-Length")) > maxBodyBytes) return privateJson({ error: "too_large" }, 413);
    const text = await request.text();
    if (Buffer.byteLength(text) > maxBodyBytes) return privateJson({ error: "too_large" }, 413);
    let body: unknown;
    try { body = JSON.parse(text); }
    catch { return privateJson({ error: "invalid_snapshot" }, 400); }
    const parsed = saveInput.safeParse(body);
    if (!parsed.success) return privateJson({ error: "invalid_snapshot" }, 400);
    const { id, observedAt, signature, result } = parsed.data;
    if (!verifyTransactionSaveKey({ id, observedAt, signature }, result)) return privateJson({ error: "invalid_snapshot" }, 400);
    const saved = await saveTransactionSnapshot(owner, { id, observedAt, result });
    return saved ? privateJson({ id }) : privateJson({ error: "storage_limit" }, 409);
  });
}
