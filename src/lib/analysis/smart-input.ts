import { BATCH_ROW_LIMIT } from "@/lib/batch/model";
import { addressKey, chainByFormat } from "@/lib/chains/address";
import { normalizeTransactionHash } from "@/lib/transactions/model";
import type { Chain } from "@/lib/risk/types";

/**
 * What the one check field holds, by shape only (the check itself validates again):
 * one address → wallet check, one 64-hex hash (0x allowed) → transaction analysis, several addresses → batch check.
 * `unknown.entry` is the single entry that fit nothing, so the field can say why.
 */
export type SmartInput =
  | { kind: "empty" }
  | { kind: "address"; address: string; chain: Chain }
  | { kind: "hash"; hash: string }
  | { kind: "list"; addresses: string[]; skipped: number }
  | { kind: "too_many"; count: number }
  | { kind: "unknown"; entry?: string };

/** The longest text the field takes: a full batch of the longest Bitcoin addresses with separators. */
export const SMART_INPUT_LIMIT = BATCH_ROW_LIMIT * 100;

/**
 * Entries are split by line breaks, spaces, commas and semicolons; invisible characters and tron:/bitcoin: prefixes go,
 * and a bc1 address is read in lower case (bech32 ignores case).
 */
function entries(text: string) {
  return text.replace(/[\u200B-\u200D\u2060]/g, "").split(/[\s,;]+/)
    .map(entry => addressKey(entry.replace(/^(?:tron|bitcoin):/i, ""))).filter(Boolean);
}

export function recognizeSmartInput(text: string): SmartInput {
  const all = entries(text);
  if (!all.length) return { kind: "empty" };
  if (all.length === 1) {
    const [entry] = all;
    const chain = chainByFormat(entry);
    if (chain) return { kind: "address", address: entry, chain };
    const hash = normalizeTransactionHash(entry);
    return hash ? { kind: "hash", hash } : { kind: "unknown", entry };
  }
  const addresses = all.filter(entry => chainByFormat(entry));
  if (addresses.length > BATCH_ROW_LIMIT) return { kind: "too_many", count: addresses.length };
  return addresses.length ? { kind: "list", addresses, skipped: all.length - addresses.length } : { kind: "unknown" };
}

/** The batch file for a recognised list: header `address`, one address per row (addresses hold only letters and digits). */
export function smartListCsv(addresses: readonly string[]) {
  return ["address", ...addresses].join("\r\n");
}
