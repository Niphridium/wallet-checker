import type { Lang } from "@/lib/i18n";
import type { ReviewWorkflow, WorkflowStep } from "./review-workflow";

export const reviewKinds = ["kyc", "kyb"] as const;
export type ReviewKind = typeof reviewKinds[number];
export const applicationStatuses = ["queued", "reviewing", "waiting", "approved", "rejected"] as const;
export type ApplicationStatus = typeof applicationStatuses[number];

export const actionReasons = {
  start: ["accepted_for_review"],
  request_info: ["missing_evidence", "clarify_details"],
  receive_demo: ["demo_reply"],
  confirm_step: ["step_verified"],
  approve: ["checks_complete"],
  reject: ["details_unresolved", "evidence_insufficient"],
  reopen: ["second_review"],
} as const;
export type ReviewAction = keyof typeof actionReasons;
export type ReviewReason = (typeof actionReasons)[ReviewAction][number];
export const reviewActions = ["start", "request_info", "receive_demo", "confirm_step", "approve", "reject", "reopen"] as const satisfies readonly ReviewAction[];
export const reviewReasons = reviewActions.flatMap(action => [...actionReasons[action]]);

type CheckState = "pass" | "missing" | "conflict";
type DemoCheck = { step: WorkflowStep; evidence: string; state: CheckState; replyEvidence?: string };
type DemoApplication = { kind: ReviewKind; title: Record<Lang, string>; checks: readonly DemoCheck[] };

const fixtures = {
  "DEMO-KYC-101": { kind: "kyc", title: { ru: "Сведения совпадают", en: "Matching identity details" }, checks: [
    { step: "identity", evidence: "DEMO-ID-101", state: "pass" }, { step: "details", evidence: "DEMO-MATCH-101", state: "pass" },
    { step: "address", evidence: "DEMO-ADDRESS-101", state: "pass" },
  ] },
  "DEMO-KYC-102": { kind: "kyc", title: { ru: "Проверка адреса заявителя", en: "Applicant address review" }, checks: [
    { step: "identity", evidence: "DEMO-ID-102", state: "pass" }, { step: "details", evidence: "DEMO-MATCH-102", state: "pass" },
    { step: "address", evidence: "—", state: "missing", replyEvidence: "DEMO-ADDRESS-102" },
  ] },
  "DEMO-KYC-103": { kind: "kyc", title: { ru: "Есть расхождение в сведениях", en: "Identity discrepancy" }, checks: [
    { step: "identity", evidence: "DEMO-ID-103", state: "pass" }, { step: "details", evidence: "DEMO-CONFLICT-103", state: "conflict" },
    { step: "address", evidence: "DEMO-ADDRESS-103", state: "pass" },
  ] },
  "DEMO-KYB-201": { kind: "kyb", title: { ru: "Документы компании сверены", en: "Company documents match" }, checks: [
    { step: "registry", evidence: "DEMO-REG-201", state: "pass" }, { step: "representative", evidence: "DEMO-AUTH-201", state: "pass" },
    { step: "ownership", evidence: "DEMO-OWNER-201", state: "pass" },
  ] },
  "DEMO-KYB-202": { kind: "kyb", title: { ru: "Проверка сведений о владельцах", en: "Ownership evidence review" }, checks: [
    { step: "registry", evidence: "DEMO-REG-202", state: "pass" }, { step: "representative", evidence: "DEMO-AUTH-202", state: "pass" },
    { step: "ownership", evidence: "—", state: "missing", replyEvidence: "DEMO-OWNER-202" },
  ] },
  "DEMO-KYB-203": { kind: "kyb", title: { ru: "Есть расхождение по владельцам", en: "Ownership discrepancy" }, checks: [
    { step: "registry", evidence: "DEMO-REG-203", state: "pass" }, { step: "representative", evidence: "DEMO-AUTH-203", state: "pass" },
    { step: "ownership", evidence: "DEMO-CONFLICT-203", state: "conflict" },
  ] },
} as const satisfies Record<string, DemoApplication>;

export type ApplicationId = keyof typeof fixtures;
export const applicationIds = Object.keys(fixtures) as ApplicationId[];
export function findDemoApplication(id: unknown, kind?: ReviewKind) {
  if (typeof id !== "string" || !Object.hasOwn(fixtures, id)) return;
  const key = id as ApplicationId;
  const application: DemoApplication = fixtures[key];
  return !kind || application.kind === kind ? { id: key, ...application } : undefined;
}

export type ReviewEvent = {
  id: string; application_id: ApplicationId; revision: number; status: ApplicationStatus; evidence_received: boolean;
  action: ReviewAction; reason: ReviewReason; reviewed_at: string;
  workflow_version?: number; confirmed_steps?: WorkflowStep[]; step_id?: WorkflowStep | null;
};
export type ReviewProgress = Pick<ReviewEvent, "status" | "evidence_received" | "confirmed_steps">;
export const initialReview: ReviewProgress = { status: "queued", evidence_received: false };

export function applicationChecks(application: DemoApplication, evidenceReceived: boolean): readonly DemoCheck[] {
  return evidenceReceived ? application.checks.map(check => check.replyEvidence
    ? { ...check, state: "pass", evidence: check.replyEvidence } : check) : application.checks;
}

export function nextWorkflowStep(workflow: ReviewWorkflow | undefined, progress: ReviewProgress) {
  return workflow?.version ? workflow.steps.find(step => !progress.confirmed_steps?.includes(step)) : undefined;
}

export function availableReviewActions(application: DemoApplication, progress: ReviewProgress, workflow?: ReviewWorkflow): readonly ReviewAction[] {
  switch (progress.status) {
    case "queued": return ["start"];
    case "waiting": return ["receive_demo", "reject"];
    case "approved":
    case "rejected": return ["reopen"];
    case "reviewing": {
      const checks = applicationChecks(application, progress.evidence_received);
      const step = nextWorkflowStep(workflow, progress);
      if (step && checks.some(check => check.step === step && check.state === "pass")) return ["confirm_step"];
      if (!step && checks.every(check => check.state === "pass")) return ["approve"];
      return progress.evidence_received ? ["reject"] : ["request_info", "reject"];
    }
  }
}

const nextStatus: Record<ReviewAction, ApplicationStatus> = {
  start: "reviewing", request_info: "waiting", receive_demo: "reviewing", confirm_step: "reviewing", approve: "approved", reject: "rejected", reopen: "reviewing",
};

export function applyDemoReview(application: DemoApplication, progress: ReviewProgress, action: ReviewAction, reason: ReviewReason,
  workflow?: ReviewWorkflow, step?: WorkflowStep) {
  const reasons: readonly ReviewReason[] = actionReasons[action];
  if (!reasons.includes(reason) || !availableReviewActions(application, progress, workflow).includes(action)) return;
  if (action === "confirm_step" ? !step || nextWorkflowStep(workflow, progress) !== step : step !== undefined) return;
  return { status: nextStatus[action], evidence_received: progress.evidence_received || action === "receive_demo",
    ...(workflow?.version ? { confirmed_steps: action === "reopen" ? [] : [...progress.confirmed_steps ?? [], ...(step ? [step] : [])] } : {}),
  };
}
