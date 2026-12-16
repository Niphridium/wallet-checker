import { CHAINS } from "@/lib/chains/chain";
import { z } from "zod";
import { historyKinds, historyPageSizes, historyPeriods, transactionFilters, walletFilters, type HistoryEntry } from "@/lib/analysis/history";
import { ownerRoute, privateJson } from "@/lib/api/owner-route";
import { storageClient } from "@/lib/storage/server";

const search = z.object({
  kind: z.enum(historyKinds).default("wallet"),
  q: z.string().trim().max(100).default(""),
  chain: z.enum(["all", ...CHAINS]).default("all"),
  period: z.enum(historyPeriods).default("all"),
  filter: z.enum(["all", ...walletFilters, ...transactionFilters]).default("all"),
  page: z.coerce.number().int().min(0).max(1000).default(0),
  size: z.enum(historyPageSizes).default("20"),
}).refine(value => value.filter === "all"
  || ((value.kind === "wallet" ? walletFilters : transactionFilters) as readonly string[]).includes(value.filter));

export async function GET(request: Request) {
  return ownerRoute(request, "/api/analysis-history", async owner => {
    const parsed = search.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) return privateJson({ error: "invalid_query" }, 400);
    const { kind, chain, q, period, filter, page, size } = parsed.data;
    const pageSize = Number(size);
    const { data, error } = await storageClient().rpc("list_wallet_analysis_history", {
      p_owner: owner, p_kind: kind, p_chain: chain === "all" ? null : chain,
      p_query: kind === "transaction" ? q.replace(/^0x(?=[a-f\d]+$)/i, "") || null : q || null,
      p_since: period === "all" ? null : new Date(Date.now() - Number(period) * 86_400_000).toISOString(),
      p_filter: filter === "all" ? null : filter, p_offset: page * pageSize, p_limit: pageSize,
    });
    if (error) throw error;
    const rows = data as (HistoryEntry & { total: number })[];
    return privateJson({ entries: rows.slice(0, pageSize), more: rows.length > pageSize, total: Number(rows[0]?.total ?? 0) });
  });
}
