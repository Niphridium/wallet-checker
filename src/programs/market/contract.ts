/**
 * The format `market-bundle/1`: the one description of a market file (03-market.md «Данные»; ADR-020, ADR-021, ADR-023,
 * ADR-024). The export script next to the market engine writes the file on the owner's Mac and prints its SHA-256; the
 * owner uploads the bytes and pastes the sum. The site keeps the exact text as one batch; every situation line is one signal.
 *
 * Bytes. Printable ASCII and LF, nothing else. Every line is one JSON object written the way JSON.stringify writes it
 * (no spaces, no repeated key) and ends with LF; no empty line. At most 1 MiB, 46 lines, 12 KiB a line (its LF not counted).
 * Line 1 is the header. Every other line is one selected situation, in the order of its rank.
 *
 * Every string is a code that matches a pattern below. There is no free text, so nothing from a file reaches a page,
 * PDF or table except a checked code, a number or a time (C-15, C-16). A field this file does not describe is refused:
 * no `notes`, reasons, analyst decisions, news titles or numbers of other venues (C-19, T-15).
 *
 * Header fields:
 * - `contract`: exactly `market-bundle/1`. A new version is a new schema here first, then files.
 * - `dataKind`, `basis`, `venue`: `synthetic` only with the basis `synthetic` and a venue `syn-…`, and the other way round.
 *   The basis of public data arrives with its first loader (MS2); until then a `public` file is refused.
 * - `engine`: name, version and state. State `none`: an invented set, no engine ran.
 * - `observedFrom`, `observedUntil` (whole minutes), `exportedAt` (whole seconds): UTC. The period lasts at most 7 days.
 * - `rules`: every rule the file names, with its version. A line that names a rule missing here is refused. A typology
 *   code joins a rule only after the owner has read its clause and written down the date (03-market.md, question 4; C-42).
 * - `selection`: the version of the selection and its numbers, see SELECTION_V1.
 * - `gaps`: collection gaps inside the period.
 * - `counts`: all situations of the period; the ones not selected by reason; per pair, situations by severity (up to 50 pairs).
 *
 * Situation fields:
 * - `id`: `<venue>:<pair>:<start as YYYYMMDDTHHMMZ>`, the first minute of the situation.
 * - `start`, `end`, `peak`, `detectedAt`: UTC, whole minutes. `end` is the first minute after the situation;
 *   `minutes` = end − start. `detectedAt`: when the engine computed it.
 * - `rules`: code, minutes the rule fired, `excess` = measured value / threshold as a decimal string. The first rule is
 *   the main one (the signal's `rule`), the others become `coRules`.
 * - `risk`: the engine's ordering score 0–100, not a probability. `concurrentPairs`: other pairs with a situation at the same time.
 * - `coverage`: `complete` with no marks, or `partial` with marks from COVERAGE_NOTES.
 * - `promote`: `rank` (the line's place, 1…), `reason` `ranked` or `sample`, `severity`.
 * - `series`: one-minute points from `from`: open, high, low, close and volume as decimal strings, at most 120; it covers
 *   the situation and at most 30 minutes on each side. `marks`: the points where a rule fired; for each rule as many as its minutes.
 */
import { z } from "@/lib/zod";

export const CONTRACT = "market-bundle/1";

/** Limits of one file. Bytes, lines and line size are checked on the bytes, before any line is parsed. */
export const BUNDLE_LIMITS = {
  bytes: 1024 * 1024,
  lines: 46,
  lineBytes: 12 * 1024,
  periodDays: 7,
  rules: 40,
  situationRules: 21, // the signal's `rule` and at most 20 `coRules`
  seriesPoints: 120,
  seriesMargin: 30, // minutes of series before the start and after the end
  gaps: 100,
  pairs: 50,
  countsText: 4096, // the counters are kept as JSON text of at most 4 KB
} as const;

/**
 * Selection, version 1 («собственная эвристика Мерея», 03-market.md «Отбор, версия 1»; ADR-023). The export script selects;
 * the header repeats these numbers and the site checks the lines against them:
 * 1. only settled situations: the end lies at least `settleMinutes` before `observedUntil`;
 * 2. up to `ranked` lines in rank order, of them at most `rankedHigh` high and at most `rankedLowMedium` low and medium;
 * 3. then up to `sample` random lines from the rest, always severity low.
 */
export const SELECTION_V1 = { version: 1, ranked: 40, rankedHigh: 10, rankedLowMedium: 35, sample: 5, settleMinutes: 60 } as const;

/** What one file may add to the inbox: the core's daily reserve of one source (high 10; low and medium together 40). */
export const SIGNAL_LIMITS = {
  total: SELECTION_V1.ranked + SELECTION_V1.sample,
  high: SELECTION_V1.rankedHigh,
  lowMedium: SELECTION_V1.rankedLowMedium + SELECTION_V1.sample,
} as const;

/** Completeness marks (03-market.md «Отметки полноты»). Any mark makes a situation `partial`; a partial one is never high. */
export const COVERAGE_NOTES = ["late_fill", "backfilled", "gap_adjacent", "trades_missing", "baseline_short"] as const;

/**
 * A rule code is a family and a number: `TRD-02`. The family says what the rule reads: PRC the price and VOL the volume of
 * minute candles, TRD single trades, CLS the close of the hour or day. Families of order and trade logs come with participants.
 */
export const RULE_FAMILIES = ["PRC", "VOL", "TRD", "CLS"] as const;
export type RuleFamily = (typeof RULE_FAMILIES)[number];

const VENUE = "[a-z0-9]+(?:-[a-z0-9]+){0,4}";
const SYMBOL = "[A-Z0-9]{2,20}";
export const PATTERNS = {
  venue: new RegExp(`^${VENUE}$`),
  symbol: new RegExp(`^${SYMBOL}$`),
  rule: new RegExp(`^(?:${RULE_FAMILIES.join("|")})-[0-9]{2}$`),
  version: /^[0-9a-z]+(?:[./+_-][0-9a-z]+)*$/,
  engine: /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/,
  minute: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:00Z$/,
  second: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/,
  decimal: /^(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{1,12})?$/,
  situation: new RegExp(`^(${VENUE}):(${SYMBOL}):([0-9]{8}T[0-9]{4}Z)$`),
} as const;

/** A time that exists in the calendar: 2026-02-30 is refused even though it matches the pattern. */
const real = (text: string) => {
  const time = Date.parse(text);
  return Number.isFinite(time) && new Date(time).toISOString() === text.replace("Z", ".000Z");
};
const minute = z.string().regex(PATTERNS.minute).refine(real);
const second = z.string().regex(PATTERNS.second).refine(real);
const decimal = z.string().regex(PATTERNS.decimal);
const count = z.int().min(0).max(1_000_000);
const ruleCode = z.string().regex(PATTERNS.rule);
const version = z.string().max(32).regex(PATTERNS.version);
const symbol = z.string().regex(PATTERNS.symbol);
const points = z.array(decimal).min(1).max(BUNDLE_LIMITS.seriesPoints);

export const bundleHeader = z.strictObject({
  contract: z.literal(CONTRACT),
  dataKind: z.enum(["synthetic", "public"]),
  basis: z.enum(["synthetic"]),
  venue: z.string().max(32).regex(PATTERNS.venue),
  engine: z.strictObject({ name: z.string().max(32).regex(PATTERNS.engine), version, state: z.enum(["none"]) }),
  observedFrom: minute,
  observedUntil: minute,
  exportedAt: second,
  rules: z.array(z.strictObject({ code: ruleCode, version })).max(BUNDLE_LIMITS.rules),
  selection: z.strictObject({
    version: z.literal(SELECTION_V1.version),
    ranked: z.literal(SELECTION_V1.ranked),
    rankedHigh: z.literal(SELECTION_V1.rankedHigh),
    rankedLowMedium: z.literal(SELECTION_V1.rankedLowMedium),
    sample: z.literal(SELECTION_V1.sample),
    settleMinutes: z.literal(SELECTION_V1.settleMinutes),
  }),
  gaps: z.array(z.strictObject({ from: minute, to: minute })).max(BUNDLE_LIMITS.gaps),
  counts: z.strictObject({
    situations: count,
    notSelected: z.strictObject({ low: count, below_cut: count, open_not_settled: count }),
    pairs: z.array(z.strictObject({ symbol, high: count, medium: count, low: count })).max(BUNDLE_LIMITS.pairs),
  }),
});

export const bundleSituation = z.strictObject({
  id: z.string().max(80).regex(PATTERNS.situation),
  start: minute,
  end: minute,
  peak: minute,
  minutes: z.int().min(1).max(BUNDLE_LIMITS.seriesPoints),
  detectedAt: minute,
  rules: z.array(z.strictObject({ code: ruleCode, minutes: z.int().min(1).max(BUNDLE_LIMITS.seriesPoints), excess: decimal }))
    .min(1).max(BUNDLE_LIMITS.situationRules),
  risk: z.int().min(0).max(100),
  concurrentPairs: z.int().min(0).max(10_000),
  coverage: z.strictObject({ state: z.enum(["complete", "partial"]), notes: z.array(z.enum(COVERAGE_NOTES)).max(COVERAGE_NOTES.length) }),
  promote: z.strictObject({
    rank: z.int().min(1).max(SIGNAL_LIMITS.total),
    reason: z.enum(["ranked", "sample"]),
    severity: z.enum(["low", "medium", "high"]),
  }),
  series: z.strictObject({ from: minute, o: points, h: points, l: points, c: points, v: points }),
  marks: z.array(z.strictObject({ i: z.int().min(0).max(BUNDLE_LIMITS.seriesPoints - 1), code: ruleCode }))
    .max(BUNDLE_LIMITS.seriesPoints * 4),
});

export type BundleHeader = z.infer<typeof bundleHeader>;
export type BundleSituation = z.infer<typeof bundleSituation>;
export type Severity = BundleSituation["promote"]["severity"];

/** `2026-11-02T10:15:00Z` → `20261102T1015Z`: the minute as it stands in a situation id. */
export const compactMinute = (time: string) => `${time.slice(0, 4)}${time.slice(5, 7)}${time.slice(8, 10)}T${time.slice(11, 13)}${time.slice(14, 16)}Z`;

/** Venue, pair and first minute of a situation id that matched PATTERNS.situation. */
export function situationParts(id: string) {
  const match = PATTERNS.situation.exec(id);
  if (!match) throw new Error("not a situation id");
  return { venue: match[1], symbol: match[2], minute: match[3] };
}
