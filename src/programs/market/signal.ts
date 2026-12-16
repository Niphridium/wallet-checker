/**
 * One selected situation as a signal envelope v1 (work/contract.md §6; 03-market.md «Сигнал»; ADR-023). Pure: it builds
 * the object and sends nothing anywhere.
 *
 * - `dedupeKey` `market:<id>` holds no threshold, rule version or detection time: a new export of the same situation
 *   with other thresholds is a duplicate.
 * - `groupKey` `market:<venue>:<pair>:<UTC date of the start>`: one triage task per pair and day.
 * - `sourceRef` points at the batch and at the exact line (its number and the SHA-256 of its text).
 * - The minute series stays in the batch; the facts carry what triage needs without opening it.
 */
import { RULE_FAMILIES, situationParts, type BundleHeader, type BundleSituation, type RuleFamily, type Severity } from "./contract";
import type { Bundle, BundleItem } from "./import";

/** The stored batch the signals point at: its id and the SHA-256 of the whole file. */
export type BatchRef = { id: string; sha256: string };
type RuleRef = { code: string; version: string };

export type SituationFacts = {
  start: string;
  end: string;
  peak: string;
  minutes: number;
  rules: { code: string; minutes: number; excess: string }[];
  families: RuleFamily[];
  engineRisk: number;
  concurrentPairs: number;
  basis: BundleHeader["basis"];
  selection: { version: BundleHeader["selection"]["version"]; rank: number; reason: BundleSituation["promote"]["reason"] };
  engine: { version: string; state: BundleHeader["engine"]["state"] };
};

export type MarketSignal = {
  v: 1;
  source: "market";
  sourceRef: { kind: "market_batch"; id: string; sha256: string; item: string; itemSha256: string };
  kind: "market.situation";
  rule: RuleRef;
  coRules: RuleRef[];
  severity: Severity;
  dataKind: BundleHeader["dataKind"];
  subjects: [{ type: "instrument"; venue: string; symbol: string }, { type: "situation"; venue: string; symbol: string; firstMinute: string }];
  occurredAt: string;
  detectedAt: string;
  coverage: BundleSituation["coverage"];
  dedupeKey: string;
  groupKey: string;
  facts: SituationFacts;
};

export function situationSignal(batch: BatchRef, header: BundleHeader, item: BundleItem): MarketSignal {
  const { situation } = item;
  const { venue, symbol, minute } = situationParts(situation.id);
  const versions = new Map(header.rules.map(rule => [rule.code, rule.version]));
  const [main, ...others] = situation.rules.map(({ code }) => {
    const version = versions.get(code);
    if (version === undefined) throw new Error(`rule ${code} is not in the header`);
    return { code, version };
  });
  const families = RULE_FAMILIES.filter(family => situation.rules.some(rule => rule.code.startsWith(`${family}-`)));
  return {
    v: 1,
    source: "market",
    sourceRef: { kind: "market_batch", id: batch.id, sha256: batch.sha256, item: String(item.line), itemSha256: item.sha256 },
    kind: "market.situation",
    rule: main,
    coRules: others,
    severity: situation.promote.severity,
    dataKind: header.dataKind,
    subjects: [{ type: "instrument", venue, symbol }, { type: "situation", venue, symbol, firstMinute: minute }],
    occurredAt: situation.start,
    detectedAt: situation.detectedAt,
    coverage: { state: situation.coverage.state, notes: [...situation.coverage.notes] },
    dedupeKey: `market:${situation.id}`,
    groupKey: `market:${venue}:${symbol}:${situation.start.slice(0, 10)}`,
    facts: {
      start: situation.start,
      end: situation.end,
      peak: situation.peak,
      minutes: situation.minutes,
      rules: situation.rules.map(({ code, minutes, excess }) => ({ code, minutes, excess })),
      families,
      engineRisk: situation.risk,
      concurrentPairs: situation.concurrentPairs,
      basis: header.basis,
      selection: { version: header.selection.version, rank: situation.promote.rank, reason: situation.promote.reason },
      engine: { version: header.engine.version, state: header.engine.state },
    },
  };
}

/** The signals of a checked bundle, in file order: one per situation line. */
export const bundleSignals = (batch: BatchRef, bundle: Bundle): MarketSignal[] =>
  bundle.items.map(item => situationSignal(batch, bundle.header, item));
