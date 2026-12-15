import type { Chain, RiskLevel } from "@/lib/risk/types";
import { parseTransactionLookup, type TransactionDetails } from "@/lib/transactions/model";

export const historyKinds = ["wallet", "transaction"] as const;
export type HistoryKind = typeof historyKinds[number];
export const walletFilters = ["high", "medium", "low", "insufficient", "stopped"] as const;
export const transactionFilters = ["confirmed", "pending", "failed", "unknown"] as const;
export const historyPeriods = ["all", "7", "30", "90"] as const;
export const historyPageSizes = ["20", "50", "100"] as const;

export type HistoryEntry = {
  kind: HistoryKind | "deep" | "stopped";
  id: string;
  chain: Chain;
  subject: string;
  observed_at: string;
  level: RiskLevel | null;
  score: number | null;
  status: TransactionDetails["status"] | "stopped" | null;
  complete: boolean | null;
  case_id: string | null;
  version: number | null;
  title: string | null;
};

export type HistorySearch = { q: string; chain: string; filter: string; period: string; page: number; size: string };

export function readHistoryLocation(params: Pick<URLSearchParams, "get">) {
  const kind: HistoryKind = params.get("kind") === "transaction" ? "transaction" : "wallet";
  const network = params.get("chain");
  const chain = network === "tron" || network === "bitcoin" ? network : "all";
  const legacy = kind === "transaction" ? parseTransactionLookup(chain, params.get("tx")) : undefined;
  const allowed = (value: string | null, options: readonly string[], fallback: string) =>
    value && options.includes(value) ? value : fallback;
  const page = Number(params.get("page"));
  const search: HistorySearch = {
    q: (params.get("q") ?? legacy?.hash ?? "").trim().slice(0, 100), chain,
    filter: allowed(params.get("filter"), kind === "wallet" ? walletFilters : transactionFilters, "all"),
    period: allowed(params.get("period"), historyPeriods, "all"),
    page: Number.isInteger(page) && page >= 0 && page <= 1000 ? page : 0,
    size: allowed(params.get("size"), historyPageSizes, "20"),
  };
  return { kind, search };
}

export function historyPath(kind: HistoryKind, search: HistorySearch) {
  const query = new URLSearchParams({ kind });
  if (search.q.trim()) query.set("q", search.q.trim());
  if (search.chain !== "all") query.set("chain", search.chain);
  if (search.filter !== "all") query.set("filter", search.filter);
  if (search.period !== "all") query.set("period", search.period);
  if (search.page) query.set("page", String(search.page));
  if (search.size !== "20") query.set("size", search.size);
  return `/analysis/history?${query}`;
}
