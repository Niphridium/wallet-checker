import { isValidBitcoinAddress } from "./bitcoin";
import { normalizeAddress, validateTronAddress, type AddressErrorCode } from "./tron";
import type { Chain } from "@/lib/risk/types";
export async function validateAddress(input: string): Promise<
  { ok: true; address: string; chain: Chain } | { ok: false; error: AddressErrorCode; length?: number }
> {
  const address = normalizeAddress(input).replace(/^bitcoin:/i, "");
  if (/^(bc1|[13])/i.test(address)) {
    if (!await isValidBitcoinAddress(address)) return { ok: false, error: "bad_bitcoin" };
    return { ok: true, chain: "bitcoin", address: /^bc1/i.test(address) ? address.toLowerCase() : address };
  }
  const tron = await validateTronAddress(address);
  return tron.ok ? { ...tron, chain: "tron" } : tron;
}
