import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { caseResponse } from "@/lib/cases/server";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { storageClient, storageConfigured } from "@/lib/storage/server";
import type { IntegrationScope } from "./model";

const keyPattern = /^wc_[A-Za-z0-9_-]{43}$/;
const reads = {
  "reports:read": { rpc: "read_wallet_report_with_key", idField: "p_report" },
  "transactions:read": { rpc: "read_wallet_transaction_with_key", idField: "p_transaction" },
} as const;
type ReadScope = keyof typeof reads & IntegrationScope;

function hashKey(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function issueIntegrationKey() {
  const secret = `wc_${randomBytes(32).toString("base64url")}`;
  return { id: randomUUID(), secret, hash: hashKey(secret) };
}

export function integrationKeyHash(request: Request) {
  const secret = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  return secret && keyPattern.test(secret) ? hashKey(secret) : null;
}

export function integrationUnauthorized() {
  return caseResponse({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
}

type KeyRead<Snapshot> = { status: "unauthorized" | "forbidden" | "not_found" } | { status: "found"; snapshot: Snapshot };

export async function withIntegrationSnapshot<Snapshot>(
  request: Request, params: Promise<{ id: string }>, scope: ReadScope, respond: (snapshot: Snapshot) => Response,
) {
  const limit = rateLimit(`integration-read:${clientIp(request.headers)}`, 60);
  if (!limit.ok) return caseResponse({ error: "rate_limit" }, 429, { "Retry-After": String(limit.retryAfter) });
  const keyHash = integrationKeyHash(request);
  if (!keyHash) return integrationUnauthorized();
  const id = z.uuid().safeParse((await params).id).data;
  if (!id) return caseResponse({ error: "invalid_snapshot_id" }, 400);
  if (!storageConfigured()) return caseResponse({ error: "unavailable" }, 503);
  const { rpc, idField } = reads[scope];
  try {
    const { data, error } = await storageClient().rpc(rpc, { p_hash: keyHash, [idField]: id });
    if (error) throw error;
    const result: KeyRead<Snapshot> = data;
    if (result.status === "unauthorized") return integrationUnauthorized();
    if (result.status === "forbidden") return caseResponse({ error: "insufficient_scope" }, 403);
    if (result.status === "not_found") return caseResponse({ error: "not_found" }, 404);
    if (result.status === "found") return respond(result.snapshot);
    return caseResponse({ error: "unavailable" }, 503);
  } catch {
    return caseResponse({ error: "unavailable" }, 503);
  }
}
