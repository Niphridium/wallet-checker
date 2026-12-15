import { z } from "zod";
import { caseBody, caseRequest, caseResponse, readCase } from "@/lib/cases/server";
import { caseReviewsTable, readReview, reviewFields, revisionFields } from "@/lib/cases/review-server";
import { storageClient } from "@/lib/storage/server";

type Context = { params: Promise<{ id: string }> };
const version = z.number().int().min(1).max(2_147_483_647);
const input = z.union([
  z.object({ id: z.uuid(), version, email: z.email().max(254) }).strict(),
  z.object({ id: z.uuid(), version, priorReviewId: z.uuid(), revisionNote: z.string().trim().min(1).max(2000) }).strict(),
]);

export async function GET(request: Request, { params }: Context) {
  return caseRequest(request, async owner => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success || !await readCase(owner, id, undefined, false)) return caseResponse({ error: "not_found" }, 404);
    const { data, error } = await storageClient().from(caseReviewsTable).select(`${reviewFields},${revisionFields},reviewer_email,reviewer_id`)
      .eq("case_id", id).eq("owner_id", owner).order("created_at", { ascending: false }).limit(30);
    if (error) throw error;
    const reviews = data.map(({ reviewer_id, ...row }) => ({
      ...row, can_resubmit: row.status === "changes_requested" && !row.revoked_at && Boolean(reviewer_id),
    }));
    return caseResponse({ reviews });
  });
}

export async function POST(request: Request, { params }: Context) {
  return caseRequest(request, async (owner, user) => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return caseResponse({ error: "not_found" }, 404);
    const parsed = input.safeParse(await caseBody(request));
    if (!parsed.success) return caseResponse({ error: "invalid_review" }, 400);
    const assignment = parsed.data;
    const args = { p_owner: owner, p_case: id, p_review: assignment.id, p_version: assignment.version };
    const db = storageClient();
    const email = "email" in assignment ? assignment.email.toLowerCase() : "";
    if (email && email === user.email?.toLowerCase()) return caseResponse({ error: "self_review" }, 400);
    const { data, error } = await ("email" in assignment
      ? db.rpc("start_wallet_case_review", { ...args, p_email: email })
      : db.rpc("resubmit_wallet_case_review", { ...args, p_prior: assignment.priorReviewId, p_note: assignment.revisionNote }));
    if (error) throw error;
    if (data === "not_found") return caseResponse({ error: "not_found" }, 404);
    if (data !== "saved") return caseResponse({ error: "conflict" }, 409);
    const review = await readReview(parsed.data.id);
    return review ? caseResponse({ id: review.id }) : caseResponse({ error: "unavailable" }, 503);
  });
}
