import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { OfacEntry } from "./ofac";
let data: { publishDate: string | null; count: number; addresses: Record<string, OfacEntry> } | undefined;
try { data = JSON.parse(readFileSync(path.join(process.cwd(), "data", "ofac-bitcoin.json"), "utf8")); } catch { /* Missing source is reported as unavailable, never as a clean match. */ }
export const bitcoinOfacEntries = data?.addresses ?? {};
export const BITCOIN_OFAC_META = { available: !!data, publishDate: data?.publishDate ?? null, count: data?.count ?? 0 };
export function bitcoinOfacLookup(address: string): OfacEntry | undefined { return bitcoinOfacEntries[address]; }
