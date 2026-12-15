import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";
import { validateAddress } from "@/lib/chains/address";
import { csvCells } from "./csv";
import { entryKinds } from "./named";

export const namedInput = z.object({
  kind: z.enum(entryKinds), value: z.string().trim().min(1).max(254),
  reason: z.string().trim().max(500).default(""), valid_until: z.iso.date().nullable().default(null),
  network: z.string().trim().max(15).optional(),
});

export function documentHash(owner: string, value: string) {
  const normalized = value.normalize("NFKC").toUpperCase().replace(/[\s-]/g, "");
  return createHash("sha256").update(owner + "\0" + normalized).digest("hex");
}

export async function normalizeEntry(owner: string, raw: unknown) {
  const parsed = namedInput.safeParse(raw);
  if (!parsed.success) return;
  const { kind, reason, valid_until, network } = parsed.data;
  let { value } = parsed.data;
  let chain: "tron" | "bitcoin" | undefined;
  if (value.includes("\0") || reason.includes("\0")) return;
  switch (kind) {
    case "wallet_address": {
      const wallet = await validateAddress(value);
      if (!wallet.ok) return;
      if (network && ![wallet.chain, wallet.chain === "bitcoin" ? "btc" : "trx"].includes(network.toLowerCase())) return;
      value = wallet.address;
      chain = wallet.chain;
      break;
    }
    case "email":
      if (!z.email().safeParse(value).success) return;
      value = value.toLowerCase();
      break;
    case "phone":
      value = value.replace(/[\s()-]/g, "");
      if (!/^\+[1-9]\d{6,14}$/.test(value)) return;
      break;
    case "country":
      value = value.toUpperCase();
      if (!/^[A-Z]{2}$/.test(value) || !new Intl.DisplayNames("en", { type: "region", fallback: "none" }).of(value) || value === "ZZ") return;
      break;
    case "ip": {
      const [ip, prefix, extra] = value.split("/");
      const version = isIP(ip);
      if (!version || ip.includes("%") || extra !== undefined) return;
      if (prefix !== undefined && (!/^\d{1,3}$/.test(prefix) || Number(prefix) > (version === 4 ? 32 : 128))) return;
      value = version === 6 ? new URL("http://[" + ip + "]").hostname.slice(1, -1) : ip;
      if (prefix !== undefined) value += "/" + Number(prefix);
      break;
    }
    case "document_number":
      if (!/[\p{L}\p{N}]/u.test(value)) return;
      value = documentHash(owner, value);
      break;
    case "application":
      if (!/^[\w-]{1,80}$/.test(value)) return;
      break;
  }
  return { kind, value, chain, reason, valid_until };
}

export async function parseNamedCsv(owner: string, csv: string) {
  const lines = csvCells(csv);
  if (lines[0]?.[0]?.trim().toLowerCase() === "kind") lines.shift();
  if (!lines.length || lines.length > 1000) throw new Error("Invalid row count");
  const rows = [];
  const invalid: number[] = [];
  for (const [index, line] of lines.entries()) {
    const [kind, value, reason, network, date] = line.map(cell => cell.trim());
    const row = line.length <= 5 && await normalizeEntry(owner, { kind, value, reason, network, valid_until: date || null });
    if (row) rows.push(row);
    else invalid.push(index + 1);
  }
  return { rows, invalid };
}
