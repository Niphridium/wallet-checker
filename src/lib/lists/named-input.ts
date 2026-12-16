import { z } from "zod";
import { validateAddress } from "@/lib/chains/address";
import { csvCells } from "./csv";

export const namedInput = z.object({
  value: z.string().trim().min(1).max(100),
  reason: z.string().trim().max(500).default(""), valid_until: z.iso.date().nullable().default(null),
  network: z.string().trim().max(15).optional(),
});

export async function normalizeEntry(raw: unknown) {
  const parsed = namedInput.safeParse(raw);
  if (!parsed.success) return;
  const { value, reason, valid_until, network } = parsed.data;
  if (reason.includes("\0")) return;
  const wallet = await validateAddress(value);
  if (!wallet.ok) return;
  if (network && ![wallet.chain, wallet.chain === "bitcoin" ? "btc" : "trx"].includes(network.toLowerCase())) return;
  return { kind: "wallet_address" as const, value: wallet.address, chain: wallet.chain, reason, valid_until };
}

/** Columns: address,reason,network,valid_until. The header row is optional. */
export async function parseNamedCsv(csv: string) {
  const lines = csvCells(csv);
  if (lines[0]?.[0]?.trim().toLowerCase() === "address") lines.shift();
  if (!lines.length || lines.length > 1000) throw new Error("Invalid row count");
  const rows = [];
  const invalid: number[] = [];
  for (const [index, line] of lines.entries()) {
    const [value, reason, network, date] = line.map(cell => cell.trim());
    const row = line.length <= 4 && await normalizeEntry({ value, reason, network, valid_until: date || null });
    if (row) rows.push(row);
    else invalid.push(index + 1);
  }
  return { rows, invalid };
}
