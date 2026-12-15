import type { PersonalCategory } from "@/lib/lists/model";

export const reviewDecisions = ["confirmed", "disputed", "outdated"] as const;
export const reviewConfidence = ["low", "medium", "high"] as const;
export type ReviewDecision = typeof reviewDecisions[number];
export type ReviewConfidence = typeof reviewConfidence[number];

export type EntityReview = {
  id: string;
  revision: number;
  label: string;
  label_category: PersonalCategory;
  label_source: string;
  label_updated_at: string;
  decision: ReviewDecision;
  confidence: ReviewConfidence | null;
  rationale: string;
  evidence_url: string | null;
  reviewed_at: string;
};
export type EntityReviewEntry = { id: string; label: string; updated_at: string; active: boolean };
export type EntityReviews = { entry: EntityReviewEntry | null; reviews: EntityReview[]; more: boolean };
