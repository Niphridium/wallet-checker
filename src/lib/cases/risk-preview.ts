import { z } from "@/lib/zod";

/*
 * The personal risk profile of a case, as versions saved before wave D1a hold it (plan.md, D1a «Удаляется»). Nothing
 * edits or computes it any more: a scheme of «Схемы» is the owner's policy now. This file only reads an old version's
 * profile and describes it; a new version carries the profile of the previous one unchanged.
 */
export const RISK_PREVIEW_VERSION = "case-risk-v1";
export const FOUR_LEVEL_RISK_VERSION = "case-risk-v2";
const tierWeights = z.object({
  high: z.number().min(0).max(100),
  medium: z.number().min(0).max(100),
  low: z.number().min(0).max(100),
}).strict();
export type RiskProfile = { ofacWeight: number; direct: number; intermediary: number; medium: number; high: number;
  critical?: number; extended?: number; tiers?: z.infer<typeof tierWeights> };
export const TIER_RISK_VERSION = "case-risk-v3";

function validRiskProfile(profile: RiskProfile) {
  const { tiers, ...parameters } = profile;
  return Object.values(parameters).every(Number.isFinite)
    && (tiers === undefined || (tierWeights.safeParse(tiers).success && profile.ofacWeight >= tiers.high && tiers.high >= tiers.medium && tiers.medium >= tiers.low))
    && (profile.extended === undefined || (tiers !== undefined && profile.extended >= 0 && profile.extended <= profile.intermediary))
    && profile.ofacWeight >= 0 && profile.ofacWeight <= 100
    && profile.direct >= 0 && profile.direct <= 1
    && profile.intermediary >= 0 && profile.intermediary <= profile.direct
    && Number.isInteger(profile.medium) && Number.isInteger(profile.high)
    && profile.medium >= 1 && profile.medium < profile.high && profile.high <= 100
    && (profile.critical === undefined || (Number.isInteger(profile.critical) && profile.high < profile.critical && profile.critical <= 100));
}

const riskParameters = z.object({
  ofacWeight: z.number(), direct: z.number(), intermediary: z.number(), medium: z.number(), high: z.number(),
});
export const savedRiskProfile = z.discriminatedUnion("version", [
  z.object({ version: z.literal(RISK_PREVIEW_VERSION), parameters: riskParameters.strict().refine(validRiskProfile) }),
  z.object({ version: z.literal(TIER_RISK_VERSION), parameters: riskParameters.extend({ critical: z.number().optional(), extended: z.number().optional(), tiers: tierWeights }).strict().refine(validRiskProfile) }),
  z.object({ version: z.literal(FOUR_LEVEL_RISK_VERSION), parameters: riskParameters.extend({ critical: z.number() }).strict().refine(validRiskProfile) }),
]);
export type SavedRiskProfile = z.infer<typeof savedRiskProfile>;

export function describeRiskParameters(profile: RiskProfile, ru: boolean) {
  const number = new Intl.NumberFormat(ru ? "ru" : "en", { maximumFractionDigits: 20 });
  const values = [profile.ofacWeight, profile.direct, profile.intermediary, profile.medium, profile.high].map(n => number.format(n));
  const labels = ru ? ["Вес OFAC", "Прямая связь", "Через посредника", "Средний от", "Высокий от"]
    : ["OFAC weight", "Direct", "Via intermediary", "Medium from", "High from"];
  if (profile.critical !== undefined) {
    labels.push(ru ? "Критический от" : "Critical from");
    values.push(number.format(profile.critical));
  }
  if (profile.extended !== undefined) {
    labels.push(ru ? "Через двух и более посредников" : "Via two or more intermediaries");
    values.push(number.format(profile.extended));
  }
  if (profile.tiers) {
    labels.push(ru ? "Высокий вес" : "High weight", ru ? "Средний вес" : "Medium weight", ru ? "Низкий вес" : "Low weight");
    values.push(...[profile.tiers.high, profile.tiers.medium, profile.tiers.low].map(n => number.format(n)));
  }
  return labels.map((label, index) => label + " " + values[index]).join(" · ");
}
