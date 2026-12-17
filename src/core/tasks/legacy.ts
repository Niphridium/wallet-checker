import { z } from "@/lib/zod";
import type { Lang } from "@/lib/i18n";
import type { Chain } from "@/lib/risk/types";
import { subjectWallet } from "@/core/signals/model";

/**
 * A radar signal from before «Входящие» that became no signal of C2 (no rise of risk; ADR-047, «Компромиссы»):
 * 20261217070100_copy_alerts.sql keeps it as the journal row `legacy.alert` on its monitor and its status changes as
 * `legacy.alert_status` rows; read_legacy_alerts (20261217030000) reads them. Nothing changes them any more: the address
 * history lists them and a case that cites one shows it, read-only.
 */
export const LEGACY_STATUSES = ["new", "in_progress", "closed"] as const;
export type LegacyStatus = (typeof LEGACY_STATUSES)[number];
export const LEGACY_STATUS_LABELS: Record<LegacyStatus, Record<Lang, string>> = {
  new: { ru: "Новый", en: "New" }, in_progress: { ru: "В работе", en: "In progress" }, closed: { ru: "Закрыт", en: "Closed" },
};
/** Signals before the move on one page of the address history. */
export const LEGACY_PAGE = 30;

const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const status = z.enum(LEGACY_STATUSES);
const risk = z.object({ before: z.string().max(40), after: z.string().max(40), score: z.number().nullish(), previousScore: z.number().nullish() });
const methodology = z.object({ before: z.string().max(80).nullable(), after: z.string().max(80).nullable() });
const row = z.object({
  alert: z.object({
    alert: z.uuid(), wallet: z.string().max(120), createdAt: z.string().regex(STAMP), status, revision: z.number().int().min(0).optional(),
    closeReason: z.string().max(500).optional(), case: z.uuid().optional(), report: z.uuid().optional(),
    // `changes` as the previous release wrote it, without personal lists; or its sum and short form when it did not fit.
    changes: z.unknown().optional(), changesSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    changesShort: z.object({ risk: z.unknown().optional(), methodology: z.unknown().optional(), transactions: z.number().int().min(0).optional() }).optional(),
  }),
  history: z.array(z.object({
    revision: z.number().int().min(1), from: status, to: status, reason: z.string().max(500).optional(), changedAt: z.string().regex(STAMP),
  })),
});

export type LegacyAlert = {
  id: string; wallet: { chain: Chain; address: string } | null; createdAt: string;
  /** The status now: the last status row after the copy, or the status the copy saw. */
  status: LegacyStatus; closeReason: string | null; caseId: string | null; reportId: string | null;
  risk: z.infer<typeof risk> | null; methodology: z.infer<typeof methodology> | null;
  /** New transfers as ids, or only their number when the changes were shortened. */
  transactions: string[]; transactionCount: number;
  /** The SHA-256 of the full changes when the journal row keeps only their short form. */
  shortenedSha256: string | null;
  history: { revision: number; from: LegacyStatus; to: LegacyStatus; reason: string | null; changedAt: string }[];
};

/**
 * One row of read_legacy_alerts (`alert` is the detail of the journal row, `history` those of its status rows) as the pages
 * show it; null for anything this reader does not know.
 */
export function readLegacyAlert(value: unknown): LegacyAlert | null {
  const parsed = row.safeParse(value);
  if (!parsed.success) return null;
  const { alert, history } = parsed.data;
  const changes = alert.changes && typeof alert.changes === "object" && !Array.isArray(alert.changes) ? alert.changes as Record<string, unknown> : {};
  const short = alert.changesShort;
  const transactions = z.array(z.string().max(128)).max(10_000).safeParse(changes.transactions);
  const sorted = history.map(item => ({ ...item, reason: item.reason ?? null })).sort((a, b) => a.revision - b.revision);
  const later = sorted.filter(item => item.revision > (alert.revision ?? 0)).at(-1);
  return {
    id: alert.alert, wallet: subjectWallet(alert.wallet), createdAt: alert.createdAt,
    status: later ? later.to : alert.status,
    closeReason: later ? (later.to === "closed" ? later.reason : null) : alert.closeReason ?? null,
    caseId: alert.case ?? null, reportId: alert.report ?? null,
    risk: risk.safeParse(short ? short.risk : changes.risk).data ?? null,
    methodology: methodology.safeParse(short ? short.methodology : changes.methodology).data ?? null,
    transactions: transactions.data ?? [], transactionCount: short?.transactions ?? transactions.data?.length ?? 0,
    shortenedSha256: alert.changesSha256 ?? null,
    history: sorted,
  };
}

const LEVELS: Record<string, Record<Lang, string>> = {
  low: { ru: "низкий", en: "low" }, medium: { ru: "средний", en: "medium" }, high: { ru: "высокий", en: "high" },
};

/** What changed, as lines of text: risk, methodology, new transfers; personal lists were never kept (C-33). */
export function legacyLines(alert: LegacyAlert, lang: Lang): string[] {
  const ru = lang === "ru";
  const level = (value: string) => LEVELS[value]?.[lang] ?? value;
  const lines: string[] = [];
  if (alert.risk) {
    const { before, after, score, previousScore } = alert.risk;
    lines.push(`${ru ? "Изменение риска" : "Risk change"} · ${level(before)} → ${level(after)}`
      + (score == null ? "" : ` · ${ru ? "балл" : "score"} ${previousScore == null ? "" : `${previousScore} → `}${score}`));
  }
  if (alert.methodology) lines.push(`${ru ? "Методика" : "Methodology"} · ${alert.methodology.before ?? "—"} → ${alert.methodology.after ?? "—"}`);
  if (alert.transactionCount) lines.push(`${ru ? "Новых транзакций" : "New transactions"}: ${alert.transactionCount}`);
  if (alert.shortenedSha256) lines.push(ru ? `Изменения не поместились в журнал целиком: сохранены их краткая форма и SHA-256 ${alert.shortenedSha256}`
    : `The changes did not fit the journal in full: their short form and SHA-256 ${alert.shortenedSha256} are kept`);
  if (!lines.length) lines.push(ru ? "Менялись только личные списки. Эти данные при переносе не сохраняются."
    : "Only personal lists changed. Those data are not kept by the move.");
  return lines;
}
