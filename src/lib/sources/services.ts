import "server-only";
import type { Chain } from "@/lib/risk/types";
import tronCatalog from "../../../data/service-catalog-tron.json";
import bitcoinCatalog from "../../../data/service-catalog-bitcoin.json";

interface ServiceLabel { label: string; tag: string; source: string }
const addresses = tronCatalog.addresses as Record<string, ServiceLabel[]>;
export const SERVICE_META = { count: Object.keys(addresses).length, importedAt: tronCatalog.importedAt };
type BitcoinIndex = { importedAt: string; groups: ServiceLabel[]; addresses: Record<string, number[]> };
const bitcoinIndex: BitcoinIndex = bitcoinCatalog;
export function serviceMeta(chain: Chain) {
  if (chain === "tron") return SERVICE_META;
  const btc = bitcoinIndex;
  return { count: Object.keys(btc.addresses).length, importedAt: btc.importedAt };
}
export function serviceLookup(address: string, chain: Chain = "tron"): string[] {
  if (chain === "bitcoin") { const btc = bitcoinIndex; return [...new Set((btc.addresses[address] ?? []).map((id) => btc.groups[id].label))]; }
  return [...new Set((addresses[address] ?? []).map((entry) => entry.label))];
}
