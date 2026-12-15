import type { TransactionDetails } from "./model";

export const indexFields = ["outputIndex", "eventIndex", "contractIndex", "transferIndex"] as const;
type IndexField = typeof indexFields[number];
export type TransferSelector = { field: IndexField; index: number };
export type SavedTransfer =
  | { asset: "BTC"; outputIndex: number; to: string | null; units: string }
  | (Extract<TransactionDetails, { chain: "tron" }>["transfers"][number] & { transferIndex: number });

export function transactionTransfers(transaction: TransactionDetails): SavedTransfer[] {
  return transaction.chain === "bitcoin"
    ? transaction.outputs.map(({ address, units }, outputIndex) => ({ outputIndex, asset: "BTC", to: address, units }))
    : transaction.transfers.map(({ asset, from, to, units, eventIndex, contractIndex }, transferIndex) => ({
      transferIndex, asset, from, to, units, eventIndex, contractIndex,
    }));
}

export function transactionTransferSelector(transfer: SavedTransfer): TransferSelector {
  if (transfer.asset === "BTC") return { field: "outputIndex", index: transfer.outputIndex };
  if (transfer.eventIndex !== undefined) return { field: "eventIndex", index: transfer.eventIndex };
  if (transfer.contractIndex !== undefined) return { field: "contractIndex", index: transfer.contractIndex };
  return { field: "transferIndex", index: transfer.transferIndex };
}

export function transactionTransferQuery({ field, index }: TransferSelector) {
  return new URLSearchParams({ [field]: String(index) }).toString();
}

export function parseTransferSelector(params: URLSearchParams): TransferSelector | null | undefined {
  const entries = [...params];
  if (entries.length === 0) return undefined;
  if (entries.length !== 1) return null;
  const [[name, value]] = entries;
  const field = indexFields.find(candidate => candidate === name);
  const index = Number(value);
  return field && /^(0|[1-9]\d{0,9})$/.test(value) && index <= 2_147_483_647 ? { field, index } : null;
}

export function matchesTransfer(transfer: SavedTransfer, selector: TransferSelector) {
  const { field, index } = selector;
  return transfer.asset === "BTC" ? field === "outputIndex" && transfer.outputIndex === index
    : field !== "outputIndex" && transfer[field] === index;
}
