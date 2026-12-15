import type { Chain, RiskLevel, VerdictCode } from "@/lib/risk/types";
import { csvField } from "@/lib/lists/csv-export";

export const BATCH_ROW_LIMIT = 50;
export const BATCH_FILE_LIMIT = 32 * 1024;
export type BatchState = "pending" | "running" | "complete" | "partial" | "failed" | "invalid" | "duplicate";
export type BatchError = "columns" | "address" | "chain" | "source";
export type BatchInputRow = {
  position: number; address: string; chain: Chain | null; state: "pending" | "invalid" | "duplicate";
  duplicate_of?: number; error_code?: BatchError;
};
export type BatchRow = Omit<BatchInputRow, "state" | "duplicate_of" | "error_code"> & {
  state: BatchState; duplicate_of: number | null; error_code: BatchError | null;
  report_id: string | null; score: number | null; level: RiskLevel | null; verdict: VerdictCode | null; checked_at: string | null;
};
export type BatchSummary = { id: string; row_count: number; created_at: string };
export type Batch = BatchSummary & { rows: BatchRow[] };

export function rowsWithResults(rows: BatchRow[]) {
  const byPosition = new Map(rows.map(row => [row.position, row]));
  return rows.map(row => ({ row, result: row.duplicate_of === null ? row : byPosition.get(row.duplicate_of) ?? row }));
}

export function batchCsv(rows: BatchRow[], reportLink: (id: string) => string) {
  const header = ["row", "address", "chain", "status", "duplicate_of", "error", "score", "level", "verdict", "checked_at_utc", "report_id", "report_url"];
  const results = rowsWithResults(rows).map(({ row, result }) => [
    row.position, row.address, row.chain, result.state, row.duplicate_of, result.error_code,
    result.score, result.level, result.verdict, result.checked_at, result.report_id, result.report_id ? reportLink(result.report_id) : null,
  ]);
  return "\uFEFF" + [header, ...results].map(line => line.map(csvField).join(",")).join("\r\n") + "\r\n";
}
