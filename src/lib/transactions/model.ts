import type { Chain } from "@/lib/risk/types";
import type { Tone } from "@/lib/ui/palette";

export const transactionHash = /^[a-f\d]{64}$/i;

export function normalizeTransactionHash(input: string) {
  const hash = input.trim().replace(/^0x/i, "").toLowerCase();
  return transactionHash.test(hash) ? hash : null;
}

export type TransactionLookup = { chain: Chain; hash: string };

export function parseTransactionLookup(chain: unknown, tx: unknown): TransactionLookup | undefined {
  if ((chain !== "tron" && chain !== "bitcoin") || typeof tx !== "string") return undefined;
  const hash = normalizeTransactionHash(tx);
  return hash ? { chain, hash } : undefined;
}

type BitcoinOutput = { address: string | null; units: string };

type TransactionData = {
  txId: string;
  status: "confirmed" | "pending" | "failed" | "unknown";
  block?: number;
  timestamp?: number;
  feeUnits?: string;
};

/**
 * Цвет исполнения транзакции (docs/UI-RULES.ru.md): подтверждена — зелёный, ожидает сети — серый,
 * не подтверждено — жёлтый, ошибка — красный светлый.
 */
export const TX_STATUS_TONE: Record<TransactionData["status"], Tone> = { confirmed: "done", pending: "neutral", unknown: "attention", failed: "negative" };

export type TransactionDetails = TransactionData & (
  | { chain: "bitcoin"; inputs: ({ kind: "previous_output" } & BitcoinOutput | { kind: "coinbase" | "unknown" })[]; outputs: BitcoinOutput[] }
  | { chain: "tron"; transfers: { asset: "TRX" | "USDT"; from: string; to: string; units: string; eventIndex?: number; contractIndex?: number }[] }
);

export type TransactionAnalysis = {
  transaction: TransactionDetails;
  screening: {
    available: boolean;
    publishDate: string | null;
    matches: { address: string; uid: number; name: string }[];
  };
};

export type TransactionSnapshot = { id: string; observedAt: string; result: TransactionAnalysis };
export type TransactionSaveKey = { id: string; observedAt: string; signature: string };
export type LiveTransactionAnalysis = TransactionAnalysis & { saveKey?: TransactionSaveKey };

export function transactionSearchQuery(chain: Chain, txId: string) {
  return new URLSearchParams({ chain, tx: txId }).toString();
}

export function transactionHistoryPath(lookup?: TransactionLookup) {
  const query = new URLSearchParams({ kind: "transaction" });
  if (lookup) {
    query.set("chain", lookup.chain);
    query.set("tx", lookup.hash);
  }
  return `/analysis/history?${query}`;
}

export function formatTransactionAmount(units: string, asset: "BTC" | "TRX" | "USDT", lang: "ru" | "en") {
  const decimals = asset === "BTC" ? 8 : 6;
  const digits = units.padStart(decimals + 1, "0");
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  return `${digits.slice(0, -decimals)}${fraction ? (lang === "ru" ? "," : ".") + fraction : ""} ${asset}`;
}
