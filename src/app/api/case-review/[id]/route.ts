import { z } from "zod";
import { caseBody, caseRequest, caseResponse } from "@/lib/cases/server";
import { readReview, readReviewPacket, readReviewRevision, reviewCanRead } from "@/lib/cases/review-server";
import { reviewDecisions } from "@/lib/cases/review";
import { storageClient } from "@/lib/storage/server";

type Context = { params: Promise<{ id: string }> };
const decision = z.discriminatedUnion("action", [
  z.object({ action: z.literal("revoke") }).strict(),
  z.object({ action: z.enum(reviewDecisions), note: z.string().trim().min(1).max(2000) }).strict(),
]);

export async function GET(request: Request, { params }: Context) {
  return caseRequest(request, async (actor, user) => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return caseResponse({ error: "not_found" }, 404);
    const review = await readReview(id);
    const email = user.email_confirmed_at ? user.email?.toLowerCase() ?? null : null;
    if (!review || !reviewCanRead(review, actor, email)) return caseResponse({ error: "not_found" }, 404);
    const packet = await readReviewPacket(review);
    if (!packet) return caseResponse({ error: "not_found" }, 404);
    const revision = await readReviewRevision(review, actor, email, packet.evidence);
    return caseResponse({ packet, revision, canDecide: review.owner_id !== actor && review.status === "pending" });
  });
}

export async function PATCH(request: Request, { params }: Context) {
  return caseRequest(request, async (actor, user) => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return caseResponse({ error: "not_found" }, 404);
    const parsed = decision.safeParse(await caseBody(request));
    if (!parsed.success) return caseResponse({ error: "invalid_review" }, 400);
    const { action } = parsed.data;
    const { data, error } = await storageClient().rpc("update_wallet_case_review", {
      p_review: id, p_actor: actor, p_email: user.email_confirmed_at ? user.email?.toLowerCase() ?? null : null,
      p_action: action, p_note: action === "revoke" ? null : parsed.data.note,
    });
    if (error) throw error;
    if (data === "not_found") return caseResponse({ error: "not_found" }, 404);
    if (data !== "saved") return caseResponse({ error: "conflict" }, 409);
    return caseResponse({ id });
  });
}
