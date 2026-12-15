import type { Lang } from "@/lib/i18n";
import type { ReviewKind } from "./demo-review";

export const workflowSteps = ["identity", "details", "address", "registry", "representative", "ownership"] as const;
export type WorkflowStep = typeof workflowSteps[number];
export const workflowStepText: Record<WorkflowStep, Record<Lang, string>> = {
  identity: { ru: "Документ личности", en: "Identity document" },
  details: { ru: "Сверка сведений", en: "Identity details" },
  address: { ru: "Подтверждение адреса", en: "Proof of address" },
  registry: { ru: "Регистрация компании", en: "Company registration" },
  representative: { ru: "Полномочия представителя", en: "Representative authority" },
  ownership: { ru: "Структура владения", en: "Ownership structure" },
};

const defaultSteps: Record<ReviewKind, readonly WorkflowStep[]> = {
  kyc: ["identity", "details", "address"], kyb: ["registry", "representative", "ownership"],
};

export type ReviewWorkflow = { kind: ReviewKind; version: number; steps: readonly WorkflowStep[]; created_at?: string };
export function defaultReviewWorkflow(kind: ReviewKind): ReviewWorkflow {
  return { kind, version: 0, steps: defaultSteps[kind] };
}

export function validWorkflowSteps(kind: ReviewKind, steps: readonly WorkflowStep[]) {
  return steps.length === defaultSteps[kind].length && defaultSteps[kind].every(step => steps.includes(step));
}
