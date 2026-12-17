import { z } from "@/lib/zod";
import type { Lang } from "@/lib/i18n";
import type { Tone } from "@/lib/ui/palette";
import type { Chain } from "@/lib/risk/types";
import { MARKET_SITUATION_LABEL, marketEnvelope, marketItemPath, marketLines, type MarketEnvelope } from "@/core/kinds/market";

/**
 * A signal: the envelope of contract §6, version 1, as core_signals keeps its exact text. emit_signal checks the same
 * closed lists (core_signal_fault in 20261217030000_core_signals_tasks.sql, and for the market 20261217050000_market_batches.sql);
 * this reader only shows a stored body and returns null for anything it does not know. The radar has two kinds (ADR-047);
 * `wallet.new_transfer` does not exist. The market has one, `market.situation` (core/kinds/market.ts).
 */
export const SIGNAL_KINDS = ["wallet.risk_changed", "wallet.listed"] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];
export const SEVERITIES = ["low", "medium", "high"] as const;
export type SignalSeverity = (typeof SEVERITIES)[number];
const LEVELS = ["low", "medium", "high"] as const;
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
/** The radar's lists: the public lists of the check, OFAC and the USDT freeze list (security review of C2, L2). */
export const LIST_CODES = ["OFAC_SDN_MATCH", "OFAC_COUNTERPARTY", "USDT_FROZEN", "FROZEN_COUNTERPARTY"] as const;
export type ListCode = (typeof LIST_CODES)[number];
/** What untrustedText removes from a name: control characters and direction or invisible marks. */
const MARKS = /[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;

const reason = z.discriminatedUnion("kind", [
  // `name`: the entry of a public list, untrusted text (C-15). Pages print it as text; exports neutralise formulas.
  z.strictObject({ kind: z.literal("list"), code: z.enum(LIST_CODES), name: z.string().min(1).max(200).refine(name => !MARKS.test(name)).optional() }),
  z.strictObject({ kind: z.literal("flag"), code: z.string().regex(CODE) }),
  z.strictObject({ kind: z.literal("level"), before: z.enum(LEVELS), after: z.enum(LEVELS) }),
  z.strictObject({ kind: z.literal("score"), reference: z.number().min(0).max(100), score: z.number().min(0).max(100) }),
]);
export type RiseFact = z.infer<typeof reason>;
const rule = z.strictObject({ code: z.string().regex(/^monitor\.(?:list|flag|level|score)$/), version: z.literal(1) });
const envelope = z.strictObject({
  v: z.literal(1),
  source: z.literal("monitor"),
  sourceRef: z.strictObject({ kind: z.literal("report"), id: z.uuid(), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  kind: z.enum(SIGNAL_KINDS),
  rule,
  coRules: z.array(rule).max(20).optional(),
  severity: z.enum(SEVERITIES),
  dataKind: z.enum(["public", "synthetic"]),
  subjects: z.array(z.string().regex(/^(?:wallet|tx):(?:tron|btc):[A-Za-z0-9]{1,100}$/)).min(1).max(20),
  occurredAt: z.string().regex(STAMP).nullable().optional(),
  detectedAt: z.string().regex(STAMP),
  coverage: z.strictObject({ state: z.enum(["complete", "partial"]), notes: z.array(z.string().regex(/^[a-z][a-z0-9_.]{0,60}$/)).max(20) }),
  dedupeKey: z.string().min(8).max(200),
  groupKey: z.string().regex(/^wallet:(?:tron|btc):[A-Za-z0-9]{1,100}$/),
  facts: z.strictObject({ level: z.enum(LEVELS), score: z.number().min(0).max(100).nullable().optional(), reasons: z.array(reason).min(1).max(20) }),
// A radar signal names its own wallet and nothing else.
}).refine(signal => signal.subjects.length === 1 && signal.subjects[0] === signal.groupKey);
export type SignalEnvelope = z.infer<typeof envelope>;
/** What the radar hands to its SQL: everything but `sourceRef`, which names the report that SQL saves. */
export type SignalDraft = Omit<SignalEnvelope, "sourceRef">;

/** The envelope of any source this reader knows: the radar's or the market's. */
export type AnyEnvelope = SignalEnvelope | MarketEnvelope;

/** A stored signal: its row and its body as read; `envelope` is null when the body is not one this reader knows. */
export type StoredSignal = { id: string; received_at: string; body: string; sha256: string };
export function readSignal(row: StoredSignal): StoredSignal & { envelope: AnyEnvelope | null } {
  let value: unknown;
  try { value = JSON.parse(row.body); } catch { value = null; }
  const radar = envelope.safeParse(value);
  if (radar.success) return { ...row, envelope: radar.data };
  const market = marketEnvelope.safeParse(value);
  return { ...row, envelope: market.success ? market.data : null };
}
export type ShownSignal = ReturnType<typeof readSignal>;
/** A signal a case cites (its document keeps `receivedAt`): the envelope, or null when the text is of an unknown kind. */
export function caseSignalEnvelope(signal: { id: string; receivedAt: string; body: string; sha256: string }) {
  return readSignal({ id: signal.id, received_at: signal.receivedAt, body: signal.body, sha256: signal.sha256 }).envelope;
}

/** The subject and group key of a wallet in signals: `wallet:tron:<address>` or `wallet:btc:<address>`. */
export function walletKey(chain: Chain, address: string) {
  return `wallet:${chain === "bitcoin" ? "btc" : "tron"}:${address}`;
}

/** A subject key `wallet:<network>:<address>`: the network as the site names it and the address. */
export function subjectWallet(key: string) {
  const [kind, network, id] = key.split(":");
  return kind === "wallet" && id ? { chain: network === "btc" ? "bitcoin" as const : "tron" as const, address: id } : null;
}

export const SIGNAL_KIND_LABELS: Record<SignalKind, Record<Lang, string>> = {
  "wallet.risk_changed": { ru: "Риск вырос", en: "Risk rose" },
  "wallet.listed": { ru: "Совпадение со списком", en: "List match" },
};
export const SEVERITY_LABELS: Record<SignalSeverity, Record<Lang, string>> = {
  high: { ru: "Сильный", en: "Strong" }, medium: { ru: "Средний", en: "Medium" }, low: { ru: "Слабый", en: "Weak" },
};
/** Три цвета важности: сильный — красный, средний — жёлтый, слабый — серый (docs/UI-RULES.ru.md). */
export const SEVERITY_TONE: Record<SignalSeverity, Tone> = { high: "critical", medium: "attention", low: "neutral" };
const LEVEL_LABELS: Record<(typeof LEVELS)[number], Record<Lang, string>> = {
  low: { ru: "низкий", en: "low" }, medium: { ru: "средний", en: "medium" }, high: { ru: "высокий", en: "high" },
};

/** One reason of a rise in words; codes stay as they are, a list entry name follows as plain text. */
export function riseText(item: RiseFact, lang: Lang) {
  const ru = lang === "ru";
  switch (item.kind) {
    case "list": return `${ru ? "Новое совпадение со списком" : "New list match"} · ${item.code}${item.name ? ` · ${item.name}` : ""}`;
    case "flag": return `${ru ? "Новый фактор риска" : "New risk factor"} · ${item.code}`;
    case "level": return `${ru ? "Уровень" : "Level"} ${LEVEL_LABELS[item.before][lang]} → ${LEVEL_LABELS[item.after][lang]}`;
    case "score": return `${ru ? "Балл" : "Score"} ${item.reference} → ${item.score}`;
  }
}

/** The kind and strength of a signal in words, or what a body this reader does not know is. */
export function signalHeading(signal: AnyEnvelope | null, lang: Lang) {
  if (!signal) return lang === "ru" ? "Сигнал неизвестного вида" : "Signal of an unknown kind";
  const kind = signal.source === "market" ? MARKET_SITUATION_LABEL[lang] : SIGNAL_KIND_LABELS[signal.kind][lang];
  return `${kind} · ${SEVERITY_LABELS[signal.severity][lang]}`;
}

/** Where the evidence of a signal is shown: the check report of the radar, or the exact line of the market file. */
export function signalSource(signal: AnyEnvelope, lang: Lang) {
  const ru = lang === "ru";
  return signal.source === "market"
    ? { path: marketItemPath(signal.sourceRef.id, signal.sourceRef.item), label: ru ? "Строка файла рынка" : "Line of the market file" }
    : { path: `/account?report=${signal.sourceRef.id}#saved-report`, label: ru ? "Отчёт проверки" : "Check report" };
}

/** The facts of a signal as lines of text, the same on the page and in every export. */
export function signalLines(signal: AnyEnvelope, lang: Lang) {
  if (signal.source === "market") return marketLines(signal, lang);
  const ru = lang === "ru";
  return [
    `${ru ? "Уровень после проверки" : "Level after the check"} · ${LEVEL_LABELS[signal.facts.level][lang]}${typeof signal.facts.score === "number" ? ` · ${signal.facts.score}/100` : ""}`,
    ...signal.facts.reasons.map(item => riseText(item, lang)),
  ];
}
