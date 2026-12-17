import type { Lang } from "@/lib/i18n";
import { auditDetail, type AuditRow } from "@/core/audit/model";
import { APPROVAL_LABEL, DISPOSITION_LABELS, PRIORITY_LABELS, STATUS_LABELS, type CaseStatus, type Priority,
  type StoredDisposition } from "@/core/codes";

/** The header of a case (ADR-003): what wallet_cases holds besides the title and the version. */
export type CaseHeader = {
  status: CaseStatus; disposition: StoredDisposition | null; priority: Priority; due_at: string | null; archived: boolean; rev: number;
};

/**
 * The state of the case at export time, as every export prints it (core test 7): the header and, for a closed case,
 * its decision row of the journal with the code list, the approval («одобрено автором»), the reason and the time.
 */
export type CaseDecision = {
  status: CaseStatus;
  archived: boolean;
  priority: Priority;
  dueAt: string | null;
  disposition?: StoredDisposition;
  codeList?: number;
  approval?: "self";
  reason?: string;
  decidedAt?: string;
  /** Number of the decision row in the owner's journal. */
  seq?: number;
};

/** `close`: the newest `case.close` row of the case; it counts only when its code is the one in the header. */
export function caseDecision(header: CaseHeader, close?: AuditRow): CaseDecision {
  const decision: CaseDecision = { status: header.status, archived: header.archived, priority: header.priority, dueAt: header.due_at };
  if (header.status !== "closed" || !header.disposition) return decision;
  decision.disposition = header.disposition;
  const detail = close ? auditDetail(close) : {};
  if (!close || detail.disposition !== header.disposition) return decision;
  if (typeof detail.codes === "number") decision.codeList = detail.codes;
  if (detail.approval === "self") decision.approval = "self";
  if (typeof detail.reason === "string") decision.reason = detail.reason;
  return { ...decision, decidedAt: close.at, seq: close.seq };
}

const utc = (at: string) => `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** The header of a listed case; a field the query did not select takes the value of a case before any change. */
export function caseHeader(item: Partial<CaseHeader> & { closed?: boolean; archived?: boolean }): CaseHeader {
  return { status: item.status ?? (item.closed ? "closed" : "in_work"), disposition: item.disposition ?? null,
    priority: item.priority ?? "normal", due_at: item.due_at ?? null, archived: item.archived ?? false, rev: item.rev ?? 0 };
}

/** A case in work whose deadline has passed: urgent, red (docs/UI-RULES.ru.md). */
export function caseOverdue(header: Pick<CaseHeader, "status" | "due_at">) {
  return header.status === "in_work" && !!header.due_at && Date.parse(header.due_at) < Date.now();
}

/** The decision as labelled values for PDF, CSV and XLSX. */
export function decisionRows(decision: CaseDecision, lang: Lang): [string, string][] {
  const ru = lang === "ru";
  const rows: [string, string][] = [[ru ? "Состояние" : "Status",
    STATUS_LABELS[decision.status][lang] + (decision.archived ? (ru ? " · в архиве" : " · archived") : "")]];
  if (decision.disposition) {
    rows.push([ru ? "Код закрытия" : "Closing code", `${DISPOSITION_LABELS[decision.disposition][lang]} (${decision.disposition}`
      + `${decision.codeList ? `, ${ru ? "список кодов" : "code list"} ${decision.codeList}` : ""})`]);
    if (decision.approval === "self") rows.push([ru ? "Решение" : "Decision", APPROVAL_LABEL[lang]]);
    if (decision.reason) rows.push([ru ? "Причина" : "Reason", decision.reason]);
    if (decision.decidedAt) rows.push([ru ? "Закрыт" : "Closed",
      utc(decision.decidedAt) + (decision.seq ? ` · ${ru ? "строка журнала" : "journal row"} ${decision.seq}` : "")]);
  } else {
    rows.push([ru ? "Важность" : "Priority", PRIORITY_LABELS[decision.priority][lang]]);
    rows.push([ru ? "Срок" : "Due", decision.dueAt ? utc(decision.dueAt) : (ru ? "не задан" : "none")]);
  }
  return rows;
}
