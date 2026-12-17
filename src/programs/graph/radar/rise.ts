import type { PersonalMatch } from "@/lib/lists/server";
import type { FlagCode, RiskLevel, RiskReport, Severity } from "@/lib/risk/types";

/** A score rise over the reference that is a signal (ADR-047): Merey's own heuristic; the owner set it to 6 on 2026-12-17. */
export const RISE_POINTS = 6;

/** Why a radar check is a signal. C2 maps a list match to a strong signal, a new flag or level to medium, a score rise to weak. */
export type RiseReason =
  | { kind: "list"; code: FlagCode }
  | { kind: "personal_list"; scope: PersonalMatch["scope"] }
  | { kind: "flag"; code: FlagCode }
  | { kind: "level"; before: RiskLevel; after: RiskLevel }
  | { kind: "score"; reference: number; score: number };

/** The report fields that decide whether two scores can be compared; saved reports are read with these JSON fields only. */
export type ScorePoint = {
  score?: unknown; methodologyVersion?: string | null; coverage?: string | null; verdict?: string | null; complete?: unknown;
};

const RANK: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3 };
/** Lists do not depend on the methodology, so a new match is compared across a methodology change too. */
const LIST_SOURCES = new Set(["ofac_sdn", "tether_blacklist"]);

/** Both reports are complete and use the same methodology and coverage: their scores, levels and flags can be compared. */
export function sameScale(a: ScorePoint, b: ScorePoint) {
  return a.complete === true && b.complete === true && a.verdict !== "insufficient" && b.verdict !== "insufficient"
    && !!a.methodologyVersion && a.methodologyVersion === b.methodologyVersion && (a.coverage ?? null) === (b.coverage ?? null)
    && Number.isFinite(a.score) && Number.isFinite(b.score);
}

/** The reference score (CA-7): the lowest comparable score among the address's reports since the last rise signal. */
export function riseReference(points: ScorePoint[], previous: ScorePoint, current: ScorePoint) {
  const scores = [previous, ...points].flatMap(point => sameScale(point, current) ? [Number(point.score)] : []);
  return scores.length ? Math.min(...scores) : null;
}

type ListMatch = { code: FlagCode; address: string | null };

/** Addresses matched in OFAC or the USDT freeze list, from the evidence of list flags. A flag saved without evidence matches by its code. */
function listMatches(report: RiskReport) {
  return report.flags.filter(flag => LIST_SOURCES.has(flag.source) && flag.severity !== "info").flatMap((flag): ListMatch[] => {
    const addresses = (flag.evidence ?? []).flatMap(item => item.kind === "ofac" || item.kind === "tether" ? [item.address] : []);
    return addresses.length ? addresses.map(address => ({ code: flag.code, address })) : [{ code: flag.code, address: null }];
  });
}

/** Blocklist and custom list matches by key; a trusted address is not a risk. Edits of the label or reason are the same match. */
function personalListings(report: RiskReport) {
  return new Map((report.personalMatches ?? []).filter(match => match.category !== "trusted")
    .map(match => [JSON.stringify([match.listId ?? "", match.address, match.category]), match.scope]));
}

/** NEW_ADDRESS turns into YOUNG_ADDRESS as the address ages: one factor that only fades. */
const factor = (code: FlagCode) => code === "YOUNG_ADDRESS" ? "NEW_ADDRESS" : code;

/**
 * Every way the risk of `current` stands above `previous`: new list matches, new personal list matches, and on one scale
 * new or graver flags, a higher level and a higher score, by any number of points. The address card shows them as «почему
 * вырос» (wave R2). An incomplete report has none.
 */
export function riseReasons(previous: RiskReport, current: RiskReport): RiseReason[] {
  if (previous.complete !== true || current.complete !== true) return [];
  const known = listMatches(previous);
  const listed = new Set(listMatches(current).filter(match => !known.some(seen => seen.code === match.code
    && (seen.address === null || match.address === null || seen.address === match.address))).map(match => match.code));
  const reasons: RiseReason[] = [...listed].map(code => ({ kind: "list" as const, code }));
  const personal = personalListings(previous);
  const scopes = new Set([...personalListings(current)].filter(([key]) => !personal.has(key)).map(([, scope]) => scope));
  for (const scope of ["address", "counterparty"] as const) if (scopes.has(scope)) reasons.push({ kind: "personal_list", scope });
  if (sameScale(previous, current)) {
    const before = new Map(previous.flags.map(flag => [factor(flag.code), RANK[flag.severity]]));
    for (const flag of current.flags) {
      if (flag.severity !== "info" && !listed.has(flag.code) && RANK[flag.severity] > (before.get(factor(flag.code)) ?? 0)) {
        reasons.push({ kind: "flag", code: flag.code });
      }
    }
    if (RANK[current.level] > RANK[previous.level]) reasons.push({ kind: "level", before: previous.level, after: current.level });
    if (current.score > previous.score) reasons.push({ kind: "score", reference: previous.score, score: current.score });
  }
  return reasons;
}

/**
 * Whether the risk of the address rose since the previous check (ADR-047): riseReasons with a score counted only RISE_POINTS
 * above the reference. A fall, new transfers and a vanished flag are history only. `baseline` is the reference score;
 * null when no saved report is comparable. An incomplete check is never a rise.
 */
export function riskRise(previous: RiskReport, current: RiskReport, baseline: number | null): RiseReason[] | null {
  const reasons: RiseReason[] = riseReasons(previous, current).filter(reason => reason.kind !== "score");
  const reference = Math.min(baseline ?? previous.score, previous.score);
  if (sameScale(previous, current) && current.score > previous.score && current.score - reference >= RISE_POINTS) {
    reasons.push({ kind: "score", reference, score: current.score });
  }
  return reasons.length ? reasons : null;
}
