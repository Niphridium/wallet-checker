import { z } from "@/lib/zod";
import type { Lang } from "@/lib/i18n";

/**
 * The kind `market.situation` (contract §6; 03-market.md «Сигнал»; ADR-023): one selected situation of an uploaded market
 * file as a signal envelope v1. src/programs/market builds the envelopes; emit_signal checks the same closed lists
 * (core_signal_fault_market in 20261217050000_market_batches.sql); pages and exports read a stored body with this schema.
 * Format 1 has no accounts and no persons: the subjects are the pair and the situation (`market.participant` comes in MS4).
 * Every string is a code that matches a pattern, so nothing from a file reaches a page except a code, a number or a time.
 */
export const MARKET_SOURCE = "market";
export const MARKET_SITUATION = "market.situation";

/** Completeness marks (03-market.md «Отметки полноты»). Any mark makes a situation `partial`; a partial one is never high. */
export const COVERAGE_NOTES = ["late_fill", "backfilled", "gap_adjacent", "trades_missing", "baseline_short"] as const;
export type CoverageNote = (typeof COVERAGE_NOTES)[number];

/**
 * A rule code is a family and a number: `TRD-02`. The family says what the rule reads: PRC the price and VOL the volume of
 * minute candles, TRD single trades, CLS the close of the hour or day. Families of order and trade logs come with participants.
 */
export const RULE_FAMILIES = ["PRC", "VOL", "TRD", "CLS"] as const;
export type RuleFamily = (typeof RULE_FAMILIES)[number];

/**
 * Where the data of a file comes from: a closed list, the same as market_batches.basis and core_signal_fault_market
 * (20261217050000). Invented data only; the basis of public data joins it once the owner has recorded its terms.
 */
export const MARKET_BASES = ["synthetic"] as const;

const VENUE = "[a-z0-9]+(?:-[a-z0-9]+){0,4}";
const SYMBOL = "[A-Z0-9]{2,20}";
const COMPACT = "[0-9]{8}T[0-9]{4}Z";
/** Patterns of the codes a market file and its signals hold. The file format adds its own on top (programs/market/contract.ts). */
export const MARKET_PATTERNS = {
  venue: new RegExp(`^${VENUE}$`),
  symbol: new RegExp(`^${SYMBOL}$`),
  rule: new RegExp(`^(?:${RULE_FAMILIES.join("|")})-[0-9]{2}$`),
  version: /^[0-9a-z]+(?:[./+_-][0-9a-z]+)*$/,
  minute: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:00Z$/,
  decimal: /^(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{1,12})?$/,
  situation: new RegExp(`^(${VENUE}):(${SYMBOL}):(${COMPACT})$`),
} as const;
const INSTRUMENT_KEY = new RegExp(`^instrument:${VENUE}:${SYMBOL}$`);
const SITUATION_KEY = new RegExp(`^situation:${VENUE}:${SYMBOL}:${COMPACT}$`);
/** `market:<venue>:<pair>:<UTC day>`: the group of one triage task. */
const GROUP = new RegExp(`^market:(${VENUE}):(${SYMBOL}):([0-9]{4}-[0-9]{2}-[0-9]{2})$`);

const minute = z.string().regex(MARKET_PATTERNS.minute);
const ruleCode = z.string().regex(MARKET_PATTERNS.rule);
const version = z.string().max(32).regex(MARKET_PATTERNS.version);
const rule = z.strictObject({ code: ruleCode, version });
const hex = z.string().regex(/^[0-9a-f]{64}$/);
const situationMinutes = z.int().min(1).max(120);

export const marketEnvelope = z.strictObject({
  v: z.literal(1),
  source: z.literal(MARKET_SOURCE),
  /** The batch, the line of the file (the header is line 1) and the sums of both. */
  sourceRef: z.strictObject({ kind: z.literal("market_batch"), id: z.uuid(), sha256: hex, item: z.string().regex(/^(?:[2-9]|[1-3][0-9]|4[0-6])$/), itemSha256: hex }),
  kind: z.literal(MARKET_SITUATION),
  rule,
  coRules: z.array(rule).max(20),
  severity: z.enum(["low", "medium", "high"]),
  dataKind: z.enum(["synthetic", "public"]),
  subjects: z.tuple([z.string().regex(INSTRUMENT_KEY), z.string().regex(SITUATION_KEY)]),
  occurredAt: minute,
  detectedAt: minute,
  coverage: z.strictObject({ state: z.enum(["complete", "partial"]), notes: z.array(z.enum(COVERAGE_NOTES)).max(COVERAGE_NOTES.length) }),
  dedupeKey: z.string().min(8).max(200),
  groupKey: z.string().regex(GROUP),
  facts: z.strictObject({
    start: minute,
    end: minute,
    peak: minute,
    minutes: situationMinutes,
    rules: z.array(z.strictObject({ code: ruleCode, minutes: situationMinutes, excess: z.string().regex(MARKET_PATTERNS.decimal) })).min(1).max(21),
    families: z.array(z.enum(RULE_FAMILIES)).min(1).max(RULE_FAMILIES.length),
    /** The engine's ordering score 0–100, not a probability. */
    engineRisk: z.int().min(0).max(100),
    concurrentPairs: z.int().min(0).max(10_000),
    basis: z.enum(MARKET_BASES),
    selection: z.strictObject({ version: z.literal(1), rank: z.int().min(1).max(45), reason: z.enum(["ranked", "sample"]) }),
    engine: z.strictObject({ version, state: z.literal("none") }),
  }),
});
export type MarketEnvelope = z.infer<typeof marketEnvelope>;

/** The pair and the UTC day of a market task, from its group key; null for any other key. */
export function marketGroup(key: string) {
  const match = GROUP.exec(key);
  return match ? { venue: match[1], symbol: match[2], day: match[3] } : null;
}

/** Where the exact line of a situation is shown: the program «Рынок», its batch and its line. */
export const marketItemPath = (batch: string, line: number | string) => `/market?batch=${batch}&item=${line}`;

export const MARKET_SITUATION_LABEL: Record<Lang, string> = { ru: "Ситуация на рынке", en: "Market situation" };
/** A triage task of the market: the situations of one pair and UTC day. */
export const MARKET_TASK_LABEL: Record<Lang, string> = { ru: "Ситуации рынка", en: "Market situations" };
export const COVERAGE_LABELS: Record<CoverageNote, Record<Lang, string>> = {
  late_fill: { ru: "данные пришли позже чем через 10 минут", en: "the data arrived more than 10 minutes late" },
  backfilled: { ru: "минуты дозагружены после паузы", en: "minutes loaded after a pause" },
  gap_adjacent: { ru: "пропуск данных в 20 минутах до начала", en: "a data gap in the 20 minutes before the start" },
  trades_missing: { ru: "часть сделок движок уже удалил", en: "the engine already removed some trades" },
  baseline_short: { ru: "у правила мало истории", en: "the rule has little history" },
};

const time = (value: string) => value.slice(11, 16);

/** The facts of a situation as lines of text, the same on the page and in every export. */
export function marketLines(signal: MarketEnvelope, lang: Lang) {
  const ru = lang === "ru";
  const { facts } = signal;
  const [, venue, symbol] = signal.subjects[0].split(":");
  const versions = new Map([signal.rule, ...signal.coRules].map(item => [item.code, item.version]));
  // A «·» stays at the end of its line: the space before it does not break.
  return ([
    `${ru ? "Пара" : "Pair"} ${symbol} · ${ru ? "площадка" : "venue"} ${venue}${signal.dataKind === "synthetic" ? ` · ${ru ? "выдуманные данные" : "invented data"}` : ""}`,
    `${ru ? "Время UTC" : "Time UTC"} ${facts.start.slice(0, 10)}\u00a0${time(facts.start)}–${facts.end.slice(0, 10) === facts.start.slice(0, 10) ? "" : `${facts.end.slice(0, 10)}\u00a0`}`
      + `${time(facts.end)} · ${ru ? "пик" : "peak"} ${time(facts.peak)} · ${facts.minutes}\u00a0${ru ? "мин" : "min"}`,
    ...facts.rules.map(item => `${ru ? "Правило" : "Rule"} ${item.code} (${ru ? "версия" : "version"} ${versions.get(item.code) ?? "—"}) · `
      + `${item.minutes}\u00a0${ru ? "мин" : "min"} · ×${item.excess} ${ru ? "к порогу" : "of the threshold"}`),
    `${ru ? "Балл движка" : "Engine score"} ${facts.engineRisk}/100 (${ru ? "только для порядка разбора, не вероятность" : "for the order of triage only, not a probability"}) · `
      + `${ru ? "других пар в то же время" : "other pairs at the same time"} ${facts.concurrentPairs}`,
    signal.coverage.state === "complete" ? (ru ? "Данные полные" : "Complete data")
      : `${ru ? "Данные неполные" : "Incomplete data"}: ${signal.coverage.notes.map(note => COVERAGE_LABELS[note][lang]).join("; ")}`,
    `${ru ? "Отбор, версия" : "Selection, version"} ${facts.selection.version} · ${ru ? "место" : "place"} ${facts.selection.rank} · `
      + (facts.selection.reason === "ranked" ? (ru ? "по рангу" : "by rank") : (ru ? "случайная строка" : "random line")),
  ]).map(line => line.replaceAll(" · ", "\u00a0· "));
}
