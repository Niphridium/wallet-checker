import { isValidBitcoinAddress } from "./bitcoin";
import { normalizeAddress, TRON_ADDRESS_RE, validateTronAddress, type AddressErrorCode } from "./tron";
import type { Chain } from "@/lib/risk/types";

/** Letter case matters in base58 (TRON, old Bitcoin addresses) but not in bech32 (bc1...). */
export const addressKey = (address: string) => /^bc1/i.test(address) ? address.toLowerCase() : address;

/** Chain by the shape of the address, without the checksum. For drawing only; a check uses validateAddress(). */
export function chainByFormat(address: string): Chain | undefined {
  if (TRON_ADDRESS_RE.test(address)) return "tron";
  if (/^(?:[13][1-9A-HJ-NP-Za-km-z]{25,34}|bc1[ac-hj-np-z02-9]{11,87})$/.test(address)) return "bitcoin";
}

export async function validateAddress(input: string): Promise<
  { ok: true; address: string; chain: Chain } | { ok: false; error: AddressErrorCode; length?: number }
> {
  const address = normalizeAddress(input).replace(/^bitcoin:/i, "");
  if (/^(bc1|[13])/i.test(address)) {
    if (!await isValidBitcoinAddress(address)) return { ok: false, error: "bad_bitcoin" };
    return { ok: true, chain: "bitcoin", address: addressKey(address) };
  }
  const tron = await validateTronAddress(address);
  return tron.ok ? { ...tron, chain: "tron" } : tron;
}
