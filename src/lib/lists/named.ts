import type { Chain } from "@/lib/risk/types";

export const namedCategories = ["blacklist", "trusted", "custom"] as const;
export type NamedCategory = typeof namedCategories[number];
export type NamedList = { id: string; name: string; category: NamedCategory; entries: number };
/** Named lists hold wallet addresses only. Rows of the removed kinds are never returned. */
export type NamedEntry = { id: string; value: string; chain: Chain; reason: string; valid_until?: string | null; created_at: string };

export type WalletMembership = Pick<NamedEntry, "id" | "reason" | "valid_until" | "created_at"> & { list_id: string };
export function namedWalletPath(list: string, address: string, record?: string) {
  const query = new URLSearchParams({ list, wallet: address });
  if (record) query.set("record", record);
  return "/lists?" + query;
}

/** Keeps a database row only when it is a wallet address entry. */
export function namedWalletEntry(row: unknown): NamedEntry | undefined {
  if (!row || typeof row !== "object") return;
  const { kind, id, value, chain, reason, valid_until, created_at } = row as Record<string, unknown>;
  if (kind !== "wallet_address" || typeof id !== "string" || typeof value !== "string" || !value
    || (chain !== "tron" && chain !== "bitcoin") || typeof created_at !== "string") return;
  return { id, value, chain, reason: typeof reason === "string" ? reason : "", created_at,
    valid_until: typeof valid_until === "string" ? valid_until : null };
}
