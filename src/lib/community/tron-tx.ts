import "server-only";
import bs58 from "bs58";
import { hexToTron, tronFetch, USDT_CONTRACT } from "@/lib/tron/client";
import type { TxCheck } from "./types";

/**
 * Сервер сам проверяет доказательство: транзакция существует, успешна
 * и проверяемый адрес в ней — получатель или отправитель (USDT TRC-20 или TRX).
 */
export const TX_HASH_RE = /^(0x)?[0-9a-fA-F]{64}$/;
const TRANSFER_TOPIC = "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

const USDT_HEX = Buffer.from(bs58.decode(USDT_CONTRACT)).subarray(1, 21).toString("hex");

interface TxInfo { id?: string; blockTimeStamp?: number; receipt?: { result?: string }; log?: { address: string; topics: string[]; data: string }[] }
interface Tx { txID?: string; ret?: { contractRet?: string }[]; raw_data?: { timestamp?: number; contract?: { type: string; parameter: { value: { owner_address?: string; to_address?: string; amount?: number } } }[] } }

export async function checkTronTx(rawHash: string, address: string): Promise<TxCheck> {
  const txHash = rawHash.replace(/^0x/, "").toLowerCase();
  if (!TX_HASH_RE.test(txHash)) return { txHash, status: "not_found" };
  try {
    const [info, tx] = await Promise.all([
      tronFetch<TxInfo>("/wallet/gettransactioninfobyid", { method: "POST", body: JSON.stringify({ value: txHash }) }),
      tronFetch<Tx>("/wallet/gettransactionbyid", { method: "POST", body: JSON.stringify({ value: txHash, visible: true }) }),
    ]);
    if (!tx.txID) return { txHash, status: "not_found" };
    const time = new Date(info.blockTimeStamp ?? tx.raw_data?.timestamp ?? 0).toISOString();

    for (const log of info.log ?? []) {
      if (log.address.toLowerCase() !== USDT_HEX || log.topics[0] !== TRANSFER_TOPIC || log.topics.length < 3) continue;
      const from = hexToTron(log.topics[1]);
      const to = hexToTron(log.topics[2]);
      if (from !== address && to !== address) continue;
      const amount = Number(BigInt("0x" + (log.data || "0"))) / 1_000_000;
      return { txHash, status: info.receipt?.result === "SUCCESS" ? "ok" : "failed", token: "USDT", from, to, amount, time, role: to === address ? "receiver" : "sender" };
    }

    const c = tx.raw_data?.contract?.[0];
    if (c?.type === "TransferContract") {
      const { owner_address: from, to_address: to, amount } = c.parameter.value;
      if (from === address || to === address) {
        return { txHash, status: tx.ret?.[0]?.contractRet === "SUCCESS" ? "ok" : "failed", token: "TRX", from, to, amount: (amount ?? 0) / 1_000_000, time, role: to === address ? "receiver" : "sender" };
      }
    }
    return { txHash, status: "no_link", time };
  } catch {
    return { txHash, status: "failed" };
  }
}
