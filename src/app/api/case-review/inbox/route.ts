import { caseRequest, caseResponse } from "@/lib/cases/server";
import { reviewInboxPageSize, reviewInboxSearch, type ReviewInboxEntry } from "@/lib/cases/review-inbox";
import { storageClient } from "@/lib/storage/server";

export async function GET(request: Request) {
  return caseRequest(request, async (actor, user) => {
    const parsed = reviewInboxSearch.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) return caseResponse({ error: "invalid_query" }, 400);
    const { status, q, page } = parsed.data;
    const { data, error } = await storageClient().rpc("list_wallet_case_review_inbox", {
      p_actor: actor, p_email: user.email_confirmed_at ? user.email?.toLowerCase() ?? null : null,
      p_status: status === "all" ? null : status, p_query: q || null, p_offset: page * reviewInboxPageSize,
    });
    if (error) throw error;
    const rows: ReviewInboxEntry[] = data;
    return caseResponse({ entries: rows.slice(0, reviewInboxPageSize), more: rows.length > reviewInboxPageSize && page < 1000 });
  });
}
