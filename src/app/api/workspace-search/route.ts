import { z } from "zod";
import { workspaceSearchModes, type WorkspaceSearchResponse, type WorkspaceSearchResult } from "@/lib/analysis/workspace-search";
import { caseRequest, caseResponse } from "@/lib/cases/server";
import { validateAddress } from "@/lib/chains/address";
import { storageClient } from "@/lib/storage/server";
import { normalizeTransactionHash } from "@/lib/transactions/model";

const pageSize = 20;
const input = z.object({
  q: z.string().trim().min(1).max(100),
  mode: z.enum(workspaceSearchModes).default("auto"),
  page: z.coerce.number().int().min(0).max(1000).default(0),
});

export async function GET(request: Request) {
  return caseRequest(request, async owner => {
    const parsed = input.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) return caseResponse({ error: "invalid_query" }, 400);
    const { q, mode, page } = parsed.data;
    const address = mode === "auto" || mode === "address" ? await validateAddress(q) : undefined;
    const hash = mode === "auto" || mode === "transaction" ? normalizeTransactionHash(q) : null;
    if (mode === "address" && !address?.ok) return caseResponse({ error: "invalid_address" }, 400);
    if (mode === "transaction" && !hash) return caseResponse({ error: "invalid_hash" }, 400);

    const kind = address?.ok ? "address" : hash ? "transaction" : "case";
    const query = address?.ok ? address.address : hash ?? q;
    const chain = address?.ok ? address.chain : null;
    const { data, error } = await storageClient().rpc("search_wallet_workspace", {
      p_owner: owner, p_kind: kind, p_query: query, p_chain: chain, p_offset: page * pageSize,
    });
    if (error) throw error;
    const results = data as WorkspaceSearchResult[];
    return caseResponse({ kind, query, chain, results: results.slice(0, pageSize), more: results.length > pageSize } satisfies WorkspaceSearchResponse);
  });
}
