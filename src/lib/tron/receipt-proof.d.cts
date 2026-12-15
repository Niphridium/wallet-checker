import type { CollectedTransfer } from "../cases/deep-check-jobs";
export function matchTronReceipt(raw: string, txId: string, address: string, rows: CollectedTransfer[]): Promise<{ block: number; indexes: number[] }>;
