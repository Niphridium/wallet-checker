import bs58 from "bs58";

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function polymod(values: number[]): number {
  let chk = 1;
  const gen = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  for (const value of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= gen[i];
  }
  return chk >>> 0;
}
function validSegwit(input: string): boolean {
  if (input.length > 90 || (input !== input.toLowerCase() && input !== input.toUpperCase())) return false;
  const a = input.toLowerCase();
  const sep = a.lastIndexOf("1");
  const hrp = a.slice(0, sep);
  if (hrp !== "bc" || sep + 7 > a.length) return false;
  const data = [...a.slice(sep + 1)].map((c) => CHARSET.indexOf(c));
  if (data.some((v) => v < 0)) return false;
  const version = data[0];
  if (version > 16) return false;
  const expanded = [...hrp].map((c) => c.charCodeAt(0) >>> 5).concat(0, [...hrp].map((c) => c.charCodeAt(0) & 31));
  if (polymod(expanded.concat(data)) !== (version === 0 ? 1 : 0x2bc830a3)) return false;
  let acc = 0, bits = 0;
  const program: number[] = [];
  for (const v of data.slice(1, -6)) {
    acc = ((acc << 5) | v) & 0xfff;
    bits += 5;
    while (bits >= 8) { bits -= 8; program.push((acc >>> bits) & 255); }
  }
  if (bits >= 5 || ((acc << (8 - bits)) & 255)) return false;
  return program.length >= 2 && program.length <= 40 && (version !== 0 || program.length === 20 || program.length === 32);
}
export async function isValidBitcoinAddress(input: string): Promise<boolean> {
  if (/^bc1/i.test(input)) return validSegwit(input);
  if (!/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(input)) return false;
  try {
    const bytes = bs58.decode(input);
    if (bytes.length !== 25 || (bytes[0] !== 0 && bytes[0] !== 5)) return false;
    const hash = async (b: Uint8Array) => new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", b as BufferSource));
    const digest = await hash(await hash(bytes.slice(0, 21)));
    return bytes.slice(21).every((b, i) => b === digest[i]);
  } catch { return false; }
}
