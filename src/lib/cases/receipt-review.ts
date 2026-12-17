export const RECEIPT_BATCH_LIMIT = 8;
export type ReceiptStatus = "matched" | "saved" | "mismatch" | "unavailable" | "deferred" | "limit";

export type ReceiptReview = import("./model").CopiedRow & {
  id: string;
  runId: string;
  version: number;
  checkedAt: string;
  results: { txId: string; status: ReceiptStatus }[];
};

export const receiptStatusText: Record<ReceiptStatus, [string, string]> = {
  matched: ["Подтверждено", "Matched"],
  saved: ["Подтверждено ранее", "Previously matched"],
  mismatch: ["Данные расходятся", "Evidence mismatch"],
  unavailable: ["Подтверждение недоступно", "Receipt unavailable"],
  deferred: ["Запрос отложен", "Request deferred"],
  limit: ["Достигнут лимит кейса", "Case limit reached"],
};
