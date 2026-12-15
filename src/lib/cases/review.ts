import type { CaseEvidenceItem, CaseTransfer } from "./evidence";
import type { RiskFlag } from "@/lib/risk/types";
import type { CasePosition } from "./model";

export const reviewDecisions = ["approved", "changes_requested"] as const;
export const caseReviewStatusText = {
  pending: { ru: "Ожидает решения", en: "Pending" },
  approved: { ru: "Одобрено", en: "Approved" },
  changes_requested: { ru: "Возвращено на доработку", en: "Changes requested" },
};
export type ReviewDecision = typeof reviewDecisions[number];
export const reviewGraphAnchor = "review-graph";
export type CaseReviewRecord = {
  id: string;
  case_version: number;
  status: ReviewDecision | "pending";
  decision_note: string | null;
  created_at: string;
  decided_at: string | null;
  revoked_at: string | null;
};
export type AssignedReview = CaseReviewRecord & {
  reviewer_email: string;
  prior_review_id?: string | null;
  revision_note?: string | null;
  can_resubmit?: boolean;
};
export type ReviewEvidence = CaseEvidenceItem & {
  transfers: CaseTransfer[];
  transferCount: number;
  risk?: { score: number | null; complete: boolean; flags: RiskFlag[] };
};
export type ReviewPacket = {
  review: CaseReviewRecord;
  title: string;
  conclusion: string;
  evidenceVersion: number;
  evidence: ReviewEvidence[];
  positions?: Record<string, CasePosition>;
};

export type ReviewRevision = {
  note: string;
  previous?: {
    id: string;
    version: number;
    conclusion: string;
    decisionNote: string | null;
    addedReferences: string[];
    removed: Pick<CaseEvidenceItem, "reference" | "chain">[];
  };
};
