import { z } from "zod";
import { ownerRoute, privateJson } from "@/lib/api/owner-route";
import { auditPage, verifyAudit } from "@/core/audit/server";

/**
 * The owner's journal (01-core-cases.md, «Маршруты ядра»). `read`: a page of 50 rows, all or of one case, newest first,
 * continued below `cursor`. `verify=1`: a check of up to 2,000 rows of the chain from row `from`, 1 by default; with
 * `expect=<row>:<hash>`, a head the owner recorded outside the site, the first call also says whether that row still has
 * that hash. Only the owner's rows; there is no export of the whole chain, and nothing here writes a row.
 */
const number = z.string().regex(/^[1-9]\d{0,14}$/).transform(Number);
const read = z.object({
  object: z.string().regex(/^case:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/).optional(),
  cursor: number.optional(),
});
const verify = z.object({
  from: number.optional(),
  expect: z.string().regex(/^[1-9]\d{0,14}:[0-9a-f]{64}$/).transform(text => {
    const [seq, hash] = text.split(":");
    return { seq: Number(seq), hash };
  }).optional(),
}).refine(input => !(input.from && input.expect));

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const action = query.get("verify") === "1" ? "verify" : "read";
  return ownerRoute(request, { path: "/api/audit", action }, async owner => {
    if (action === "verify") {
      const input = verify.safeParse({ from: query.get("from") ?? undefined, expect: query.get("expect") ?? undefined });
      if (!input.success) return privateJson({ error: "invalid_audit" }, 400);
      return privateJson(await verifyAudit(owner, input.data.from ?? 1, input.data.expect));
    }
    const input = read.safeParse({ object: query.get("object") ?? undefined, cursor: query.get("cursor") ?? undefined });
    if (!input.success) return privateJson({ error: "invalid_audit" }, 400);
    const object = input.data.object ? { kind: "case" as const, id: input.data.object.slice("case:".length) } : undefined;
    return privateJson(await auditPage(owner, object, input.data.cursor));
  });
}
