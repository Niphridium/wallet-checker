import type { Lang } from "@/lib/i18n";

/** One row of the owner's journal as read_core_audit gives it (20261217020000_core_audit.sql). */
export type AuditRow = {
  seq: number;
  /** UTC with milliseconds: the exact text the hash covers. */
  at: string;
  actor_kind: "owner" | "system";
  actor_id: string | null;
  action: string;
  /** `task` and `monitor` since C2; `flow`, `run` and `list` since D1a: a scheme, a run of a scheme, a personal list; `batch`
   * since MS1: an uploaded market file. */
  object_kind: "case" | "evidence" | "task" | "monitor" | "flow" | "run" | "list" | "batch";
  object_id: string;
  /** JSON text of the decision; the hash covers its SHA-256, not the text. */
  detail: string;
  detail_sha256: string;
  prev_hash: string;
  hash: string;
};
export type AuditHead = { seq: number; hash: string };
/**
 * What verify_core_audit answers for one call of up to 2,000 rows. `expected`: with a head the owner recorded, whether
 * its row is still there with that hash.
 */
export type AuditCheck = { ok: boolean; checked: number; next: number | null; head: AuditHead | null; brokenAt?: number;
  expected?: "match" | "differs" | "missing" };
export type AuditPage = { rows: AuditRow[]; next: number | null };

/** Rows on one page of «Журнал» and «История». */
export const AUDIT_PAGE = 50;
export const GENESIS = "0".repeat(64);

/**
 * The text whose SHA-256 is the hash of a row: previous hash, number, owner, time, actor kind and id, action, object kind
 * and id, and the SHA-256 of the detail, one per line. The same in SQL (core_audit_hash) and in assets/verify-case.html.
 */
export function auditHashInput(row: AuditRow, owner: string) {
  return [row.prev_hash, String(row.seq), owner, row.at, row.actor_kind, row.actor_id ?? "", row.action,
    row.object_kind, row.object_id, row.detail_sha256].join("\n");
}

/** The detail of a row as an object; an unreadable one is empty (the hash still covers it). */
export function auditDetail(row: Pick<AuditRow, "detail">): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(row.detail);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export const ACTION_LABELS: Record<string, Record<Lang, string>> = {
  "case.version": { ru: "Сохранена версия", en: "Version saved" },
  "case.close": { ru: "Кейс закрыт", en: "Case closed" },
  "case.reopen": { ru: "Возвращён в работу", en: "Returned to work" },
  "case.archive": { ru: "Отправлен в архив", en: "Archived" },
  "case.restore": { ru: "Возвращён из архива", en: "Restored from archive" },
  "case.export": { ru: "Выгрузка", en: "Export" },
  "evidence.backfill": { ru: "Суммы доказательств записаны", en: "Evidence sums recorded" },
  "evidence.mismatch": { ru: "Сумма не совпала", en: "Sum mismatch" },
  "legacy.close": { ru: "Закрыт прежним выпуском сайта", en: "Closed by the previous release" },
  "legacy.reopen": { ru: "Открыт прежним выпуском сайта", en: "Reopened by the previous release" },
  "task.open": { ru: "Задача открыта", en: "Task opened" },
  "task.start": { ru: "Задача взята в работу", en: "Task started" },
  "task.release": { ru: "Задача возвращена в очередь", en: "Task released" },
  "task.close": { ru: "Задача закрыта", en: "Task closed" },
  "task.reopen": { ru: "Задача открыта снова", en: "Task reopened" },
  "task.priority": { ru: "Изменена важность", en: "Priority changed" },
  "task.due": { ru: "Изменён срок", en: "Deadline changed" },
  "task.comment": { ru: "Комментарий", en: "Comment" },
  "task.attach_case": { ru: "Задача привязана к кейсу", en: "Task linked to a case" },
  "task.open_case": { ru: "Из задачи открыт кейс", en: "Case opened from the task" },
  "task.acknowledge": { ru: "Уведомление прочитано", en: "Notice acknowledged" },
  "signal.capped": { ru: "Сигналы не сохранены", en: "Signals not saved" },
  "monitor.change": { ru: "Изменён список радара", en: "Radar list changed" },
  "legacy.alert_status": { ru: "Статус сигнала до переноса (человек не записан)", en: "Signal status before the move (person not recorded)" },
  "legacy.alert": { ru: "Сигнал радара до переноса", en: "Radar signal before the move" },
  "flow.request": { ru: "Запрошен выпуск схемы", en: "Scheme release requested" },
  "flow.approve": { ru: "Версия схемы одобрена и работает", en: "Scheme version approved and live" },
  "flow.reject": { ru: "Версия схемы отклонена", en: "Scheme version rejected" },
  "flow.offline": { ru: "Схема снята с работы", en: "Scheme taken offline" },
  "flow.archive": { ru: "Схема в архиве", en: "Scheme archived" },
  "flow.export": { ru: "Выгрузка схемы", en: "Scheme export" },
  "run.decision": { ru: "Решение схемы", en: "Scheme decision" },
  "list.change": { ru: "Изменён личный список", en: "Personal list changed" },
  "market.import": { ru: "Загружен файл рынка", en: "Market file uploaded" },
};

export const ACTOR_LABELS: Record<AuditRow["actor_kind"], Record<Lang, string>> = {
  owner: { ru: "Автор", en: "Author" }, system: { ru: "Сайт", en: "Site" },
};
