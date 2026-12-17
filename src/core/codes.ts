import type { Lang } from "@/lib/i18n";
import type { Tone } from "@/lib/ui/palette";

/**
 * How a case is closed: the codes, list version 2 (01-core-cases.md, «Коды закрытия»; ADR-003). transition_case in
 * 20261217020000_core_audit.sql checks the same list and writes the list version into every decision row.
 */
export const CODE_LIST = 2;
export const DISPOSITIONS = ["suspicion", "other_unfair_practice", "explained", "accepted_practice",
  "false_positive_logic", "false_positive_data", "insufficient_data"] as const;
export type Disposition = (typeof DISPOSITIONS)[number];
/** `not_recorded`: a case closed before C1; nobody chooses it. */
export type StoredDisposition = Disposition | "not_recorded";

export const DISPOSITION_LABELS: Record<StoredDisposition, Record<Lang, string>> = {
  suspicion: { ru: "Обоснованное подозрение", en: "Reasonable suspicion" },
  other_unfair_practice: { ru: "Иная недобросовестная практика", en: "Other unfair practice" },
  explained: { ru: "Подозрительно, но объяснено", en: "Suspicious but explained" },
  accepted_practice: { ru: "Допустимое исключение", en: "Accepted exception" },
  false_positive_logic: { ru: "Ошибка правила", en: "Rule error" },
  false_positive_data: { ru: "Ошибка данных", en: "Data error" },
  insufficient_data: { ru: "Решить нельзя", en: "Cannot decide" },
  not_recorded: { ru: "Не записан (закрыт до журнала)", en: "Not recorded (closed before the journal)" },
};

/** One person closes with these and signs it as the author (approval «self»); they need the saved conclusion. */
export const SELF_APPROVED: readonly Disposition[] = ["suspicion", "other_unfair_practice"];
/** These need evidence in the current version: a check, a deep check or a saved path. */
export const NEEDS_EVIDENCE: readonly Disposition[] = ["explained", "accepted_practice"];
export const APPROVAL_LABEL: Record<Lang, string> = { ru: "одобрено автором", en: "approved by the author" };

export const PRIORITIES = ["high", "normal", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABELS: Record<Priority, Record<Lang, string>> = {
  high: { ru: "Высокая", en: "High" }, normal: { ru: "Обычная", en: "Normal" }, low: { ru: "Низкая", en: "Low" },
};
/** Цвет по правилу трёх цветов (docs/UI-RULES.ru.md): высокая — срочно, красный; остальные — серый. */
export const PRIORITY_TONE: Record<Priority, Tone> = { high: "critical", normal: "neutral", low: "neutral" };
/** Days to the deadline when a case returns to work (the owner's decision of 2026-12-16). */
export const DUE_DAYS: Record<Priority, number> = { high: 1, normal: 7, low: 20 };

export type CaseStatus = "in_work" | "closed";
export const STATUS_LABELS: Record<CaseStatus, Record<Lang, string>> = {
  in_work: { ru: "В работе", en: "In work" }, closed: { ru: "Закрыт", en: "Closed" },
};
/** В работе — светло-оранжевый, закрыт (работа выполнена) — зелёный. */
export const STATUS_TONE: Record<CaseStatus, Tone> = { in_work: "progress", closed: "done" };

/** A reason of a decision: 20 to 2,000 characters (as the database counts them) without the white space around it. */
export const REASON_LENGTH = { min: 20, max: 2000 } as const;
/** Control characters C0 and C1 except the line feed; transition_case refuses them too (security review of C1, F8). */
export function reasonHasControl(text: string) {
  return /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(text.trim());
}
export function reasonFits(text: string) {
  const length = [...text.trim()].length;
  return length >= REASON_LENGTH.min && length <= REASON_LENGTH.max && !reasonHasControl(text);
}
