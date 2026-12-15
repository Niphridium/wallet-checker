import { z } from "zod";
import { caseBody, caseRequest, caseResponse } from "@/lib/cases/server";
import { validateAddress } from "@/lib/chains/address";
import { personalSourceUrl } from "@/lib/entities/model";
import { reviewConfidence, reviewDecisions, type EntityReview, type EntityReviewEntry } from "@/lib/entities/reviews";
import { storageClient } from "@/lib/storage/server";

const pageSize = 10;
const reviewFields = "id,revision,label,label_category,label_source,label_updated_at,decision,confidence,rationale,evidence_url,reviewed_at";
const parameters = z.object({
  address: z.string().trim().min(1).max(100), before: z.coerce.number().int().min(1).max(2147483647).optional(),
});
const body = z.object({
  entryId: z.uuid(), id: z.uuid(), expected: z.number().int().min(0).max(2147483646), labelUpdatedAt: z.iso.datetime({ offset: true }),
  decision: z.enum(reviewDecisions), confidence: z.enum(reviewConfidence).nullable(),
  rationale: z.string().trim().min(1).max(500).refine(text => !text.includes("\0")),
  evidenceUrl: z.string().trim().max(1000),
});

export async function GET(request: Request) {
  return caseRequest(request, async owner => {
    const query = parameters.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!query.success) return caseResponse({ error: "invalid_query" }, 400);
    const valid = await validateAddress(query.data.address);
    if (!valid.ok) return caseResponse({ error: "invalid_address" }, 400);
    const db = storageClient();
    const { data: entry, error: entryError } = await db.from("wallet_personal_addresses").select("id,label,updated_at,active")
      .eq("owner_id", owner).eq("chain", valid.chain).eq("address", valid.address).maybeSingle<EntityReviewEntry>();
    if (entryError) throw entryError;
    if (!entry) return caseResponse({ entry: null, reviews: [], more: false });
    let page = db.from("wallet_entity_reviews").select(reviewFields).eq("entry_id", entry.id);
    if (query.data.before !== undefined) page = page.lt("revision", query.data.before);
    const { data, error } = await page.order("revision", { ascending: false }).limit(pageSize + 1);
    if (error) throw error;
    const reviews = data as EntityReview[];
    return caseResponse({ entry, reviews: reviews.slice(0, pageSize), more: reviews.length > pageSize });
  });
}

export async function POST(request: Request) {
  return caseRequest(request, async owner => {
    const parsed = body.safeParse(await caseBody(request));
    if (!parsed.success) return caseResponse({ error: "invalid_review" }, 400);
    const review = parsed.data;
    const evidence = review.evidenceUrl ? personalSourceUrl(review.evidenceUrl) : null;
    if ((review.evidenceUrl && (!evidence || evidence.length > 1000)) || (review.decision === "confirmed" && !evidence)) {
      return caseResponse({ error: "invalid_evidence" }, 400);
    }
    if ((review.decision === "confirmed") !== (review.confidence !== null)) return caseResponse({ error: "invalid_review" }, 400);
    const { data: outcome, error } = await storageClient().rpc("record_wallet_entity_review", {
      p_owner: owner, p_entry: review.entryId, p_id: review.id, p_expected: review.expected, p_label_updated_at: review.labelUpdatedAt,
      p_decision: review.decision, p_confidence: review.confidence, p_rationale: review.rationale, p_evidence_url: evidence,
    });
    if (error) throw error;
    if (outcome === "saved") return caseResponse({ id: review.id });
    if (outcome === "not_found") return caseResponse({ error: outcome }, 404);
    return caseResponse({ error: outcome }, 409);
  });
}
