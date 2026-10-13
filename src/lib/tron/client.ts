import "server-only";
import bs58 from "bs58";

/**
 * Минимальный клиент публичного TronGrid API (открытые on-chain данные).
 * Ключ необязателен: без него лимит ~3 запроса/сек, с ключом — выше.
 * Ключ бесплатный: https://www.trongrid.io → переменная TRONGRID_API_KEY.
 * Перед коммерческим запуском — прочитать ToS TronGrid.
 */

const BASE = "https://api.trongrid.io";
export const USDT_CONTRACT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const USDT_DECIMALS = 1_000_000;
const API_KEY = process.env.TRONGRID_API_KEY;

/* --- ограничитель частоты: разносим СТАРТ запросов, сами запросы идут параллельно --- */
const MIN_GAP_MS = API_KEY ? 70 : 340;
let nextSlot = 0;

async function throttle<T>(fn: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + MIN_GAP_MS;
  if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
  return fn();
}

async function tronFetch<T>(path: string, init?: RequestInit, attempt = 0): Promise<T> {
  const res = await throttle(() =>
    fetch(BASE + path, {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(API_KEY ? { "TRON-PRO-API-KEY": API_KEY } : {}),
        ...init?.headers,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    }),
  );
  if (res.status === 429 && attempt < 3) {
    await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
    return tronFetch<T>(path, init, attempt + 1);
  }
  if (!res.ok) throw new Error(`TronGrid ${res.status} ${path}`);
  return res.json() as Promise<T>;
}

/** ABI-параметр: адрес без префикса 0x41, дополненный до 32 байт. */
function abiAddress(address: string): string {
  const bytes = bs58.decode(address).slice(1, 21);
  return Buffer.from(bytes).toString("hex").padStart(64, "0");
}

async function callUsdt(fn: string, address: string): Promise<bigint> {
  const data = await tronFetch<{ constant_result?: string[]; result?: { message?: string } }>(
    "/wallet/triggerconstantcontract",
    {
      method: "POST",
      body: JSON.stringify({
        owner_address: address,
        contract_address: USDT_CONTRACT,
        function_selector: fn,
        parameter: abiAddress(address),
        visible: true,
      }),
    },
  );
  const hex = data.constant_result?.[0];
  if (!hex) throw new Error(`USDT ${fn}: пустой ответ`);
  return BigInt("0x" + hex);
}

/** Заморожен ли адрес Tether (блэклист в контракте USDT-TRC20). */
export async function isUsdtBlacklisted(address: string): Promise<boolean> {
  return (await callUsdt("isBlackListed(address)", address)) === BigInt(1);
}

export async function getUsdtBalance(address: string): Promise<number> {
  return Number(await callUsdt("balanceOf(address)", address)) / USDT_DECIMALS;
}

export interface TronAccount {
  exists: boolean;
  createTime?: number;
  latestOperationTime?: number;
  trxBalance: number;
}

export async function getAccount(address: string): Promise<TronAccount> {
  const data = await tronFetch<{
    data?: { create_time?: number; latest_opration_time?: number; balance?: number }[];
  }>(`/v1/accounts/${address}`);
  const acc = data.data?.[0];
  if (!acc) return { exists: false, trxBalance: 0 };
  return {
    exists: true,
    createTime: acc.create_time,
    latestOperationTime: acc.latest_opration_time,
    trxBalance: (acc.balance ?? 0) / 1_000_000,
  };
}

export interface UsdtTransfer {
  txId: string;
  from: string;
  to: string;
  amount: number;
  timestamp: number;
}

/** Последние переводы USDT-TRC20 адреса (до `max`, по 200 за запрос). */
export async function getUsdtTransfers(address: string, max = 400): Promise<UsdtTransfer[]> {
  const out: UsdtTransfer[] = [];
  let fingerprint: string | undefined;
  while (out.length < max) {
    const qs = new URLSearchParams({
      limit: "200",
      contract_address: USDT_CONTRACT,
      only_confirmed: "true",
    });
    if (fingerprint) qs.set("fingerprint", fingerprint);
    const page = await tronFetch<{
      data?: { transaction_id: string; type?: string; from: string; to: string; value: string; block_timestamp: number }[];
      meta?: { fingerprint?: string };
    }>(`/v1/accounts/${address}/transactions/trc20?${qs}`);
    for (const t of page.data ?? []) {
      // TronGrid отдаёт в этой ленте и Approval (разрешение на списание, часто на 2^256−1) — это не перевод денег
      if (t.type !== undefined && t.type !== "Transfer") continue;
      out.push({
        txId: t.transaction_id,
        from: t.from,
        to: t.to,
        amount: Number(t.value) / USDT_DECIMALS,
        timestamp: t.block_timestamp,
      });
    }
    fingerprint = page.meta?.fingerprint;
    if (!fingerprint || !page.data?.length) break;
  }
  return out.slice(0, max);
}
