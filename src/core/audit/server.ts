import "server-only";
import { storageClient } from "@/lib/storage/server";
import { AUDIT_PAGE, type AuditCheck, type AuditHead, type AuditPage, type AuditRow } from "./model";

/**
 * The journal of the signed-in owner (20261217020000_core_audit.sql). Every call names the owner; the functions read and
 * write only that owner's rows. A row is never written from here: the SQL function that makes a change writes its row.
 */

type Read = { object?: { kind: "case"; id: string }; action?: "case.close" | "case.version"; before?: number; limit?: number };

/** Rows newest first: all of the owner's, or those of one object; `before` is the number to continue below. */
export async function readAudit(owner: string, { object, action, before, limit = AUDIT_PAGE }: Read = {}): Promise<AuditRow[]> {
  const { data, error } = await storageClient().rpc("read_core_audit", {
    p_owner: owner, p_object_kind: object?.kind ?? null, p_object_id: object?.id ?? null, p_action: action ?? null,
    p_before: before ?? null, p_limit: limit,
  });
  if (error) throw error;
  return ((data ?? []) as AuditRow[]).map(row => ({ ...row, seq: Number(row.seq) }));
}

/** One page for the screen: 50 rows and where the next page starts. */
export async function auditPage(owner: string, object?: Read["object"], before?: number): Promise<AuditPage> {
  const rows = await readAudit(owner, { object, before, limit: AUDIT_PAGE + 1 });
  const shown = rows.slice(0, AUDIT_PAGE);
  return { rows: shown, next: rows.length > AUDIT_PAGE ? shown.at(-1)!.seq : null };
}

/**
 * Checks up to 2,000 rows of the chain from `from`. With a head the owner recorded outside the site, it also says
 * whether that row still has that hash (security review of C1, F4); the next calls continue `from`.
 */
export async function verifyAudit(owner: string, from: number, expected?: AuditHead): Promise<AuditCheck> {
  const { data, error } = await storageClient().rpc("verify_core_audit", { p_owner: owner, p_from: from });
  if (error) throw error;
  if (!expected) return data as AuditCheck;
  const [row] = await readAudit(owner, { before: expected.seq + 1, limit: 1 });
  return { ...data as AuditCheck, expected: row?.seq !== expected.seq ? "missing" : row.hash === expected.hash ? "match" : "differs" };
}

/** The sums of what an export gave out: the manifest and the archive of a ZIP, or the one file of any other format. */
export type ExportSums = { manifestSha256: string; archiveSha256: string } | { fileSha256: string };
export type ExportLog = { state: "ok" | "mismatch"; sha256: string | null } | { state: "not_found" };

/**
 * The journal row of one export (C-23), written after the file is built, so a failed build writes none (review F5):
 * `ok` and a `case.export` row with the sums when the stored sum of the version matches its text now; otherwise
 * `mismatch` and an `evidence.mismatch` row, and the file is not given out.
 */
export async function logCaseExport(owner: string, caseId: string, version: number, format: string, lang: string, sums: ExportSums): Promise<ExportLog> {
  const { data, error } = await storageClient().rpc("log_case_export", {
    p_owner: owner, p_case: caseId, p_version: version, p_format: format, p_lang: lang, p_files: sums,
  });
  if (error) throw error;
  return data as ExportLog;
}
