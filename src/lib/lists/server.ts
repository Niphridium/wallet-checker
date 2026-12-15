import "server-only";
import { storageClient } from "@/lib/storage/server";
import type { RiskReport } from "@/lib/risk/types";
import { currentPersonalLabelFilter, type PersonalRow } from "./model";
import type { NamedCategory } from "./named";

export type PersonalMatch = Omit<PersonalRow, "category"> & {
  category: NamedCategory; listId?: string; scope: "address" | "counterparty"; updated_at: string;
};

export async function personalMatches(owner: string, report: RiskReport): Promise<PersonalMatch[]> {
  const addresses = [report.address, ...report.counterparties.map(p => p.address)];
  const db = storageClient();
  const [personal, named] = await Promise.all([
    db.from("wallet_personal_addresses").select("chain,address,category,label,reason,source,updated_at,valid_until")
      .eq("owner_id", owner).eq("chain", report.chain).eq("active", true).or(currentPersonalLabelFilter()).in("address", addresses),
    db.rpc("wallet_named_matches", { p_owner: owner, p_chain: report.chain, p_addresses: addresses }),
  ]);
  if (personal.error || named.error) throw new Error("Personal list unavailable");
  return [...personal.data, ...named.data].map(row => ({
    ...row, scope: row.address === report.address ? "address" : "counterparty",
  }));
}

export async function withPersonalMatches(owner: string, report: RiskReport): Promise<RiskReport> {
  return { ...report, personalMatches: await personalMatches(owner, report) };
}
