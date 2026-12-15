import type { TransactionSnapshot } from "@/lib/transactions/model";
import { transactionTransfers, type SavedTransfer, type TransferSelector } from "@/lib/transactions/transfer-selection";

export function integrationTransaction(snapshot: TransactionSnapshot, selector?: TransferSelector, selected?: SavedTransfer) {
  const { id, observedAt, result: { transaction, screening } } = snapshot;
  const transfers = selected ? [selected] : transactionTransfers(transaction);
  const addresses = selected ? new Set([selected.to, ...("from" in selected ? [selected.from] : [])]) : undefined;
  return {
    snapshotId: id, observedAt,
    chain: transaction.chain, txId: transaction.txId, status: transaction.status,
    block: transaction.block ?? null, timestamp: transaction.timestamp ?? null, feeUnits: transaction.feeUnits ?? null,
    selectedBy: selector ?? null, transfers,
    ...(transaction.chain === "bitcoin" && !selector && {
      inputs: transaction.inputs.map(item => item.kind === "previous_output"
        ? { kind: item.kind, address: item.address, units: item.units } : { kind: item.kind }),
    }),
    screening: {
      source: "ofac_sdn", available: screening.available, publishDate: screening.publishDate,
      matches: screening.matches.filter(item => !addresses || addresses.has(item.address)).map(({ address, uid }) => ({ address, uid })),
    },
  };
}
