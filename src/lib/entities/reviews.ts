import type { PersonalCategory } from "@/lib/lists/model";

export const labelReviewDecisions = ["confirmed", "disputed", "outdated"] as const;
export const reviewConfidence = ["low", "medium", "high"] as const;
export type LabelReviewDecision = typeof labelReviewDecisions[number];
export type ReviewConfidence = typeof reviewConfidence[number];

export type EntityReview = {
  id: string;
  revision: number;
  label: string;
  label_category: PersonalCategory;
  label_source: string;
  label_updated_at: string;
  decision: LabelReviewDecision;
  confidence: ReviewConfidence | null;
  rationale: string;
  evidence_url: string | null;
  reviewed_at: string;
};
export type EntityReviewEntry = { id: string; label: string; updated_at: string; active: boolean };
export type EntityReviews = { entry: EntityReviewEntry | null; reviews: EntityReview[]; more: boolean };
