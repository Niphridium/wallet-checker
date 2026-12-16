import { CHAINS } from "@/lib/chains/chain";
import { z } from "zod";
import { ownerRoute, privateJson } from "@/lib/api/owner-route";
import { validateAddress } from "@/lib/chains/address";
import { directions, transactionHash, type SavedRiskSummary } from "@/lib/reports/saved-risk";
import { readSavedRiskSnapshot } from "@/lib/reports/server";
import { storageClient } from "@/lib/storage/server";

const PAGE_SIZE = 20;
const searchInput = z.object({
  kind: z.enum(["address", "transaction"]),
  chain: z.enum(CHAINS),
  q: z.string().trim().min(1).max(100),
  direction: z.enum(directions).default("all"),
  page: z.coerce.number().int().min(0).max(1000).default(0),
});

export async function GET(request: Request) {
  return ownerRoute(request, "/api/risk-reports", async owner => {
    const params = new URL(request.url).searchParams;
    if (params.has("id")) {
      const id = z.uuid().safeParse(params.get("id"));
      if (!id.success) return privateJson({ error: "invalid_query" }, 400);
      const snapshot = await readSavedRiskSnapshot(owner, id.data);
      return snapshot ? privateJson({ snapshot }) : privateJson({ error: "not_found" }, 404);
    }

    const input = searchInput.safeParse(Object.fromEntries(params));
    if (!input.success) return privateJson({ error: "invalid_query" }, 400);
    const { kind, chain, q, direction, page } = input.data;
    let address: string | null = null;
    let txId: string | null = null;
    if (kind === "address") {
      const wallet = await validateAddress(q);
      if (!wallet.ok || wallet.chain !== chain) return privateJson({ error: "invalid_address" }, 400);
      address = wallet.address;
    } else {
      const hash = q.replace(/^0x/i, "");
      if (!transactionHash.test(hash)) return privateJson({ error: "invalid_hash" }, 400);
      txId = hash.toLowerCase();
    }
    const { data, error } = await storageClient().rpc("search_wallet_risk_reports", {
      p_owner: owner, p_chain: chain, p_address: address, p_tx_id: txId, p_direction: direction, p_offset: page * PAGE_SIZE,
    });
    if (error) throw error;
    const rows = data as SavedRiskSummary[];
    return privateJson({ reports: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE, txId });
  });
}
