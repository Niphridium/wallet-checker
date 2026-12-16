import { z } from "zod";
import { ownerActionRoute, parseJsonText, privateJson } from "@/lib/api/owner-route";
import { readCase } from "@/lib/cases/server";
import { storageClient } from "@/lib/storage/server";
import { DISPOSITIONS, PRIORITIES, reasonFits } from "@/core/codes";

/**
 * A change of the case header (ADR-003): close with a code and a reason, return to work, archive, restore. The database
 * checks the revision, the code, the reason and the evidence, changes only the header and writes one journal row in the
 * same transaction (transition_case). The answer is the case as it is now.
 */
const rev = z.int().min(0).max(2_147_483_647);
const reason = z.string().max(8000).transform(text => text.trim()).refine(reasonFits);
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("close"), rev, disposition: z.enum(DISPOSITIONS), reason }),
  z.object({ action: z.literal("reopen"), rev, reason, priority: z.enum(PRIORITIES).optional(),
    dueAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z$/).optional() }),
  z.object({ action: z.literal("archive"), rev }),
  z.object({ action: z.literal("restore"), rev }),
]);
type Input = z.infer<typeof input>;

/** Answers of transition_case that the owner can act on: a bad field (400) or the state of the case (409). */
const INVALID = new Set(["invalid_reason", "invalid_disposition", "invalid_priority", "invalid_due"]);
const REFUSED = new Set(["invalid_transition", "collection_active", "needs_conclusion", "needs_evidence"]);

function parse(text: string): Input | Response {
  const body = input.safeParse(parseJsonText(text, 10_000));
  return body.success ? body.data : privateJson({ error: "invalid_case" }, 400);
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return ownerActionRoute(request, "/api/cases/[id]/lifecycle", 40_000, parse, async (owner, body) => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return privateJson({ error: "not_found" }, 404);
    const { action, rev: expected, ...detail } = body;
    const { data, error } = await storageClient().rpc("transition_case", {
      p_owner: owner, p_actor: "owner", p_case: id, p_rev: expected, p_action: action, p_detail: detail,
    });
    if (error) throw error;
    if (data === "not_found") return privateJson({ error: "not_found" }, 404);
    // A stale revision: the header changed in another tab since this page read it (core test 18).
    if (data === "conflict") return privateJson({ error: "case_changed" }, 409);
    if (INVALID.has(data)) return privateJson({ error: data }, 400);
    if (REFUSED.has(data)) return privateJson({ error: data }, 409);
    if (data !== "saved") return privateJson({ error: "unavailable" }, 503);
    const view = await readCase(owner, id);
    return view ? privateJson(view) : privateJson({ error: "unavailable" }, 503);
  });
}
