import "server-only";
import { storageClient } from "@/lib/storage/server";
import type { ReviewKind } from "./demo-review";
import { defaultReviewWorkflow, type ReviewWorkflow } from "./review-workflow";

export async function readReviewWorkflows(owner: string, kind: ReviewKind, version?: number): Promise<ReviewWorkflow[]> {
  if (version === 0) return [defaultReviewWorkflow(kind)];
  let query = storageClient().from("wallet_demo_review_workflows")
    .select("kind,version,steps,created_at").eq("owner_id", owner).eq("kind", kind);
  if (version !== undefined) query = query.eq("version", version);
  const { data, error } = await query.order("version", { ascending: false }).limit(version === undefined ? 10 : 1);
  if (error) throw error;
  if (data.length) return data;
  if (version !== undefined) throw new Error("Pinned review workflow unavailable");
  return [defaultReviewWorkflow(kind)];
}
