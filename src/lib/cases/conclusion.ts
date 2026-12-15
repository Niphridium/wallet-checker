import { href, type Lang } from "@/lib/i18n";
import { SITE } from "@/lib/site/config";
import { caseEvidencePath } from "./evidence";

export const CONCLUSION_LIMIT = 6_000;
export const CONCLUSION_CITATION_LIMIT = 20;
export type CaseConclusionInput = { id: string; baseVersion: number; text: string; references: string[] };

export function conclusionEvidenceUrl(caseId: string, version: number, reference: string, lang: Lang) {
  return new URL(href(caseEvidencePath(caseId, version, reference), lang), SITE.url).href;
}
