import { caseResponse } from "@/lib/cases/server";
import { integrationTransaction } from "@/lib/integrations/transaction-access";
import { withIntegrationSnapshot } from "@/lib/integrations/key-access";
import type { TransactionSnapshot } from "@/lib/transactions/model";
import { matchesTransfer, parseTransferSelector, transactionTransfers } from "@/lib/transactions/transfer-selection";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withIntegrationSnapshot<TransactionSnapshot>(request, params, "transactions:read", snapshot => {
    const { transaction } = snapshot.result;
    const selector = parseTransferSelector(new URL(request.url).searchParams);
    const btc = transaction.chain === "bitcoin";
    if (selector === null || (selector && btc !== (selector.field === "outputIndex"))) {
      return caseResponse({ error: "invalid_transfer_selector" }, 400);
    }
    const selected = selector ? transactionTransfers(transaction).find(transfer => matchesTransfer(transfer, selector)) : undefined;
    if (selector && !selected) return caseResponse({ error: "transfer_not_found" }, 404);
    return caseResponse(integrationTransaction(snapshot, selector, selected));
  });
}
