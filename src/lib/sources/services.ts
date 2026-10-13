import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Chain } from "@/lib/risk/types";
import data from "../../../data/services-tron.json";

interface ServiceLabel { label: string; tag: string; source: string }
const addresses = data.addresses as Record<string, ServiceLabel[]>;
export const SERVICE_META = { count: Object.keys(addresses).length, importedAt: data.importedAt };
type BitcoinIndex = { importedAt: string; groups: ServiceLabel[]; addresses: Record<string, number[]> };
let bitcoinIndex: BitcoinIndex | undefined;
function bitcoinData(): BitcoinIndex {
  if (!bitcoinIndex) bitcoinIndex = JSON.parse(readFileSync(path.join(process.cwd(), "data", "services-bitcoin-index.json"), "utf8")) as BitcoinIndex;
  return bitcoinIndex;
}
export function serviceMeta(chain: Chain) {
  if (chain === "tron") return SERVICE_META;
  const btc = bitcoinData()!;
  return { count: Object.keys(btc.addresses).length, importedAt: btc.importedAt };
}
export function serviceLookup(address: string, chain: Chain = "tron"): string[] {
  if (chain === "bitcoin") { const btc = bitcoinData()!; return [...new Set((btc.addresses[address] ?? []).map((id) => btc.groups[id].label))]; }
  return [...new Set((addresses[address] ?? []).map((entry) => entry.label))];
}
