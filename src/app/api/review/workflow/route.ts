import { z } from "zod";
import { caseBody, caseRequest, caseResponse } from "@/lib/cases/server";
import { reviewKinds } from "@/lib/onboarding/demo-review";
import { validWorkflowSteps, workflowSteps } from "@/lib/onboarding/review-workflow";
import { readReviewWorkflows } from "@/lib/onboarding/workflow-server";
import { storageClient } from "@/lib/storage/server";

const kindSchema = z.enum(reviewKinds);
const input = z.object({
  kind: kindSchema, id: z.uuid(), expected: z.number().int().min(0).max(2147483646),
  steps: z.array(z.enum(workflowSteps)).length(3),
}).strict();

export async function GET(request: Request) {
  return caseRequest(request, async owner => {
    const kind = kindSchema.safeParse(new URL(request.url).searchParams.get("kind"));
    if (!kind.success) return caseResponse({ error: "invalid_workflow" }, 400);
    return caseResponse({ versions: await readReviewWorkflows(owner, kind.data) });
  });
}

export async function POST(request: Request) {
  return caseRequest(request, async owner => {
    const parsed = input.safeParse(await caseBody(request));
    if (!parsed.success || !validWorkflowSteps(parsed.data.kind, parsed.data.steps)) return caseResponse({ error: "invalid_workflow" }, 400);
    const { kind, id, expected, steps } = parsed.data;
    const { data: version, error } = await storageClient().rpc("save_wallet_demo_workflow", {
      p_owner: owner, p_kind: kind, p_id: id, p_expected: expected, p_steps: steps,
    });
    if (error) throw error;
    if (!version) return caseResponse({ error: "conflict" }, 409);
    return caseResponse({ version });
  });
}
