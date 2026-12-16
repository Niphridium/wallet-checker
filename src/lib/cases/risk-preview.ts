import { extendedRiskPaths } from "./risk-paths";
import { z } from "@/lib/zod";
import { attributedTransfers } from "@/lib/risk/graph";
import { scoreFromWeights, WEIGHT } from "@/lib/risk/scoring";
import type { RiskFlag, RiskLevel, RiskReport } from "@/lib/risk/types";
import type { CaseDocument } from "./model";

export const RISK_PREVIEW_VERSION = "case-risk-v1";

export const DEFAULT_RISK_PROFILE = {
  ofacWeight: WEIGHT.high,
  direct: 1,
  intermediary: 0.5,
  medium: 35,
  high: 70,
};
export const FOUR_LEVEL_RISK_VERSION = "case-risk-v2";
const tierWeights = z.object({
  high: z.number().min(0).max(100),
  medium: z.number().min(0).max(100),
  low: z.number().min(0).max(100),
}).strict();
export type RiskProfile = typeof DEFAULT_RISK_PROFILE & { critical?: number; extended?: number; tiers?: z.infer<typeof tierWeights> };
export const TIER_RISK_VERSION = "case-risk-v3";
export const DEFAULT_TIERS = { high: 70, medium: 45, low: 15 };


export function validRiskProfile(profile: RiskProfile) {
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

export function versionedRiskProfile(parameters: RiskProfile): SavedRiskProfile {
  const { critical, tiers, extended, ...base } = parameters;
  if (tiers) return { version: TIER_RISK_VERSION, parameters: { ...base, ...(critical !== undefined && { critical }), ...(extended !== undefined && { extended }), tiers } };
  return critical === undefined ? { version: RISK_PREVIEW_VERSION, parameters: base }
    : { version: FOUR_LEVEL_RISK_VERSION, parameters: { ...base, critical } };
}

export function sameRiskParameters(a: RiskProfile, b: RiskProfile) {
  return a.ofacWeight === b.ofacWeight && a.direct === b.direct && a.intermediary === b.intermediary
    && a.medium === b.medium && a.high === b.high && a.critical === b.critical && a.extended === b.extended && a.tiers?.high === b.tiers?.high && a.tiers?.medium === b.tiers?.medium && a.tiers?.low === b.tiers?.low;
}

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

type Exposure = {
  address: string;
  uid: number;
  kind: "direct" | "intermediary" | "extended";
  asset?: string;
  path: string[];
  txIds: string[];
};

export function caseRiskExposure(document: Pick<CaseDocument, "addresses" | "deepChecks" | "paths"> | undefined, report: RiskReport, includeExtended = false): Exposure[] {
  const exposures: Exposure[] = [];
  const { address, chain } = report;
  const asset = chain === "bitcoin" ? "BTC" : "USDT";
  const direct = report.flags.find(flag => flag.code === "OFAC_COUNTERPARTY");
  const transactions = new Map<string, Set<string>>();
  if (report.facts.historyStatus !== "error") {
    for (const tx of report.evidence ?? []) {
      if (tx.asset !== asset || !tx.txId) continue;
      for (const leg of attributedTransfers(tx)) {
        const peer = leg.from === address ? leg.to : leg.to === address ? leg.from : null;
        if (!peer || peer === address || !Number.isFinite(leg.amount) || leg.amount <= 0) continue;
        const hashes = transactions.get(peer) ?? new Set<string>();
        hashes.add(tx.txId);
        transactions.set(peer, hashes);
      }
    }
  }
  const directAddresses = new Set<string>();
  for (const evidence of direct?.evidence ?? []) {
    if (evidence.kind !== "ofac" || directAddresses.has(evidence.address)) continue;
    const hashes = transactions.get(evidence.address);
    if (!hashes?.size) continue;
    directAddresses.add(evidence.address);
    exposures.push({ address: evidence.address, uid: evidence.uid, kind: "direct", path: [], txIds: [...hashes] });
  }

  if (!document) return exposures;
  const sanctions = new Map<string, number>();
  const addresses = new Set(document.addresses.filter(item => item.chain === chain).map(item => item.address));
  const checked = new Set<string>();
  for (const other of [...document.deepChecks ?? []].reverse()) {
    if (other.chain !== chain || !addresses.has(other.address) || checked.has(other.address)) continue;
    checked.add(other.address);
    const match = other.flags.find(flag => flag.code === "OFAC_SDN_MATCH")?.evidence
      ?.find(evidence => evidence.kind === "ofac" && evidence.address === other.address);
    if (match?.kind === "ofac") sanctions.set(other.address, match.uid);
  }
  for (const path of document.paths ?? []) {
    if (path.chain !== chain || path.hops.length !== 2) continue;
    const [first, second] = path.hops;
    if (first.to !== second.from || first.txId === second.txId
      || !first.timestamp || !second.timestamp || first.timestamp >= second.timestamp) continue;
    const peer = first.from === address ? second.to : second.to === address ? first.from : null;
    if (!peer || peer === address || directAddresses.has(peer)) continue;
    const uid = sanctions.get(peer);
    if (uid === undefined) continue;
    exposures.push({ address: peer, uid, kind: "intermediary", path: [first.from, first.to, second.to], txIds: [first.txId, second.txId] });
  }
  if (includeExtended && sanctions.size) {
    const nearer = new Set(exposures.map(item => item.address));
    for (const item of extendedRiskPaths(document.paths ?? [], chain, address, sanctions)) {
      if (!nearer.has(item.address)) exposures.push(item);
    }
  }
  return exposures;
}

function savedFactorWeight(flag: RiskFlag, profile: RiskProfile) {
  if (!profile.tiers || flag.severity === "info") return WEIGHT[flag.severity];
  if (flag.code === "OFAC_SDN_MATCH" || (flag.code === "WATCHLIST_MATCH" && flag.params?.sanctioned)) return profile.ofacWeight;
  return profile.tiers[flag.severity];
}

export function previewCaseRisk(report: RiskReport, exposures: Exposure[], profile: RiskProfile) {
  if (!validRiskProfile(profile)) return null;
  const directFlag = report.flags.find(flag => flag.code === "OFAC_COUNTERPARTY");
  const factors = report.flags.filter(flag => flag.code !== "OFAC_COUNTERPARTY").map(flag => ({
    flag, points: savedFactorWeight(flag, profile),
  }));
  const weights = factors.map(factor => factor.points);
  const contributions = exposures.filter(item => item.kind !== "extended" || profile.extended !== undefined).map(exposure => ({
    ...exposure,
    points: profile.ofacWeight * (profile[exposure.kind] ?? 0),
  }));
  const exactAddresses = new Set(directFlag?.evidence?.flatMap(evidence => evidence.kind === "ofac" ? [evidence.address] : []));
  const supportedAddresses = new Set(exposures.filter(exposure => exposure.kind === "direct").map(exposure => exposure.address));
  const retainedWeight = directFlag && (!exactAddresses.size || [...exactAddresses].some(address => !supportedAddresses.has(address)))
    ? WEIGHT[directFlag.severity] : 0;
  // A direct link and a path can describe the same category. Use its strongest contribution once.
  const score = scoreFromWeights([...weights, Math.max(retainedWeight, ...contributions.map(item => item.points))]);
  const level: RiskLevel | "critical" = profile.critical !== undefined && score >= profile.critical ? "critical"
    : score >= profile.high ? "high" : score >= profile.medium ? "medium" : "low";
  return { score, level, contributions, retainedWeight, factors };
}
