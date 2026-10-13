import bs58 from "bs58";

/**
 * TRON-адрес: base58check, 25 байт = 0x41 + 20 байт адреса + 4 байта чек-суммы,
 * в строке начинается с "T" и имеет длину 34 символа.
 *
 * Валидация асинхронная, т.к. использует Web Crypto (одинаково работает
 * в браузере и на сервере Node.js).
 */
export const TRON_ADDRESS_RE = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;

export type AddressErrorCode =
  | "bad_bitcoin"
  | "empty"
  | "other_evm"
  | "other_btc"
  | "other_ton"
  | "no_t_prefix"
  | "bad_chars"
  | "bad_length"
  | "invalid_chars"
  | "not_tron"
  | "checksum";

export type AddressCheck =
  | { ok: true; address: string }
  | { ok: false; error: AddressErrorCode; length?: number };

/** Быстрая проверка формата (без чек-суммы) — для подсказок при вводе. */
export function looksLikeTronAddress(input: string): boolean {
  return TRON_ADDRESS_RE.test(input.trim());
}

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    data as BufferSource,
  );
  return new Uint8Array(digest);
}

/**
 * Чистит то, что люди реально вставляют: пробелы и переносы внутри адреса,
 * невидимые символы из мессенджеров, префикс «tron:» из QR-кодов.
 */
export function normalizeAddress(input: string): string {
  return input
    .replace(/[\s\u200B-\u200D\uFEFF\u00A0]/g, "")
    .replace(/^tron:/i, "");
}

/** Узнаём адреса других сетей, чтобы подсказать понятным языком. */
function otherNetwork(address: string): AddressErrorCode | null {
  if (/^0x[0-9a-fA-F]{40}$/.test(address)) return "other_evm";
  if (/^(bc1[0-9a-z]{25,62}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/.test(address)) return "other_btc";
  if (/^(EQ|UQ)[A-Za-z0-9_-]{46}$/.test(address)) return "other_ton";
  return null;
}

/** Полная проверка: формат + base58 + префикс 0x41 + чек-сумма. */
export async function validateTronAddress(input: string): Promise<AddressCheck> {
  const address = normalizeAddress(input);

  if (!address) return { ok: false, error: "empty" };
  const other = otherNetwork(address);
  if (other) return { ok: false, error: other };
  if (!address.startsWith("T")) return { ok: false, error: "no_t_prefix" };
  if (!TRON_ADDRESS_RE.test(address)) {
    return address.length === 34
      ? { ok: false, error: "bad_chars" }
      : { ok: false, error: "bad_length", length: address.length };
  }

  let bytes: Uint8Array;
  try {
    bytes = bs58.decode(address);
  } catch {
    return { ok: false, error: "invalid_chars" };
  }

  if (bytes.length !== 25 || bytes[0] !== 0x41) {
    return { ok: false, error: "not_tron" };
  }

  const payload = bytes.slice(0, 21);
  const checksum = bytes.slice(21);
  const hash = await sha256(await sha256(payload));
  const valid = checksum.every((b, i) => b === hash[i]);

  if (!valid) {
    return { ok: false, error: "checksum" };
  }

  return { ok: true, address };
}
