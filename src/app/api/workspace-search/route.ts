import { z } from "zod";
import { workspaceResultKinds, workspaceSearchModes, type WorkspaceSearchResponse, type WorkspaceSearchResult } from "@/lib/analysis/workspace-search";
import { ownerRoute, privateJson } from "@/lib/api/owner-route";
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
  return ownerRoute(request, "/api/workspace-search", async owner => {
    const parsed = input.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) return privateJson({ error: "invalid_query" }, 400);
    const { q, mode, page } = parsed.data;
    const address = mode === "auto" || mode === "address" ? await validateAddress(q) : undefined;
    const hash = mode === "auto" || mode === "transaction" ? normalizeTransactionHash(q) : null;
    if (mode === "address" && !address?.ok) return privateJson({ error: "invalid_address" }, 400);
    if (mode === "transaction" && !hash) return privateJson({ error: "invalid_hash" }, 400);

    const kind = address?.ok ? "address" : hash ? "transaction" : "case";
    const query = address?.ok ? address.address : hash ?? q;
    const chain = address?.ok ? address.chain : null;
    const { data, error } = await storageClient().rpc("search_wallet_workspace", {
      p_owner: owner, p_kind: kind, p_query: query, p_chain: chain, p_offset: page * pageSize,
    });
    if (error) throw error;
    // Until 20261217070200 the search of the previous release also returns old alerts (kind 'alert'). This release shows
    // them only in the address history, from the journal, so a row of a kind it cannot open is left out.
    const rows = data as Array<Omit<WorkspaceSearchResult, "kind"> & { kind: string }>;
    const known = new Set<string>(workspaceResultKinds);
    const results = rows.filter((row): row is WorkspaceSearchResult => known.has(row.kind));
    return privateJson({ kind, query, chain, results: results.slice(0, pageSize), more: rows.length > pageSize } satisfies WorkspaceSearchResponse);
  });
}
