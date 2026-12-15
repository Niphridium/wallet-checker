import { z } from "zod";
import { caseBody, caseRequest, caseResponse } from "@/lib/cases/server";
import { applicationIds, applyDemoReview, findDemoApplication, initialReview, reviewActions, reviewReasons, type ReviewEvent } from "@/lib/onboarding/demo-review";
import { workflowSteps } from "@/lib/onboarding/review-workflow";
import { readReviewWorkflows } from "@/lib/onboarding/workflow-server";
import { storageClient } from "@/lib/storage/server";

const table = "wallet_demo_application_reviews";
const fields = "id,application_id,revision,status,evidence_received,action,reason,reviewed_at,workflow_version,confirmed_steps,step_id";
const pageSize = 20;
const revision = z.number().int().min(0).max(2147483646);
const input = z.object({
  application: z.enum(applicationIds), id: z.uuid(), expected: revision,
  action: z.enum(reviewActions), reason: z.enum(reviewReasons),
  workflowVersion: z.number().int().min(0).max(2147483647).optional(), step: z.enum(workflowSteps).optional(),
}).strict();

export async function GET(request: Request) {
  return caseRequest(request, async owner => {
    const params = new URL(request.url).searchParams;
    const db = storageClient();
    if (!params.has("application")) {
      const { data, error } = await db.rpc("latest_wallet_demo_reviews", { p_owner: owner });
      if (error) throw error;
      return caseResponse({ current: data });
    }
    const application = findDemoApplication(params.get("application"));
    const before = z.coerce.number().int().min(1).max(2147483647).optional().safeParse(params.get("before") ?? undefined);
    if (!application || !before.success) return caseResponse({ error: "invalid_review" }, 400);
    let query = db.from(table).select(fields).eq("owner_id", owner).eq("application_id", application.id);
    if (before.data !== undefined) query = query.lt("revision", before.data);
    const { data, error } = await query.order("revision", { ascending: false }).limit(pageSize + 1);
    if (error) throw error;
    const [workflow] = await readReviewWorkflows(owner, application.kind, data[0]?.workflow_version);
    return caseResponse({ events: data.slice(0, pageSize), more: data.length > pageSize, workflow });
  });
}

export async function POST(request: Request) {
  return caseRequest(request, async owner => {
    const parsed = input.safeParse(await caseBody(request));
    if (!parsed.success) return caseResponse({ error: "invalid_review" }, 400);
    const { application: id, id: eventId, expected, action, reason, workflowVersion, step } = parsed.data;
    const application = findDemoApplication(id);
    if (!application) return caseResponse({ error: "invalid_review" }, 400);
    const db = storageClient();
    const existing = () => db.from(table).select(fields).eq("owner_id", owner).eq("id", eventId).maybeSingle<ReviewEvent>();
    const current = db.from(table).select(fields).eq("owner_id", owner).eq("application_id", id)
      .order("revision", { ascending: false }).limit(1).maybeSingle<ReviewEvent>();
    const [receipt, latest] = await Promise.all([existing(), current]);
    if (receipt.error || latest.error) throw receipt.error ?? latest.error;
    function replay(event: ReviewEvent) {
      return event.application_id === id && event.revision === expected + 1 && event.action === action && event.reason === reason
          && (event.step_id ?? undefined) === step && (event.workflow_version ?? 0) === (workflowVersion ?? 0)
        ? caseResponse({ event }) : caseResponse({ error: "conflict" }, 409);
    }
    if (receipt.data) return replay(receipt.data);
    const progress = latest.data ?? initialReview;
    if ((latest.data?.revision ?? 0) !== expected) {
      // A concurrent retry can finish between the two reads.
      const { data, error } = await existing();
      if (error) throw error;
      return data ? replay(data) : caseResponse({ error: "conflict" }, 409);
    }
    const [workflow] = await readReviewWorkflows(owner, application.kind, latest.data ? latest.data.workflow_version ?? 0 : undefined);
    if ((workflowVersion ?? 0) !== workflow.version) return caseResponse({ error: "conflict" }, 409);
    const next = applyDemoReview(application, progress, action, reason, workflow, step);
    if (!next) return caseResponse({ error: "invalid_transition" }, 409);
    const { data: outcome, error } = await db.rpc("record_wallet_demo_review", {
      p_owner: owner, p_application: id, p_id: eventId, p_expected: expected, p_status: next.status,
      p_action: action, p_reason: reason, p_evidence_received: next.evidence_received,
      p_workflow_version: workflow.version, p_steps: next.confirmed_steps ?? [], p_step: step ?? null,
    });
    if (error) throw error;
    if (outcome === "conflict") return caseResponse({ error: "conflict" }, 409);
    if (outcome !== "saved") throw new Error("Could not record demo review");
    const { data, error: readError } = await existing();
    if (readError || !data) throw new Error("Could not read saved demo review");
    return caseResponse({ event: data });
  });
}
