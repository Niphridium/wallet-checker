import "server-only";
import type { BitcoinHistoryCursor } from "../cases/deep-check-jobs";
export interface BitcoinStats { tx_count: number; funded_txo_sum: number; spent_txo_sum: number }
export interface BitcoinAccount { address: string; chain_stats: BitcoinStats; mempool_stats: BitcoinStats }
export interface BitcoinTransaction {
  txid: string;
  vin: { prevout?: { scriptpubkey_address?: string; value: number } | null }[];
  vout: { scriptpubkey_address?: string; value: number }[];
  status: { confirmed: boolean; block_time?: number; block_hash?: string };
}
const BASE = process.env.BITCOIN_API_URL || "https://blockstream.info/api";
function bitcoinRequest(path: string) {
  return fetch(`${BASE}${path}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
}
async function get<T>(path: string): Promise<T> {
  const res = await bitcoinRequest(path);
  if (!res.ok) throw new Error(`Bitcoin API HTTP ${res.status}`);
  return res.json() as Promise<T>;
}
export async function getBitcoinTransaction(txId: string): Promise<unknown> {
  const res = await bitcoinRequest(`/tx/${encodeURIComponent(txId)}`);
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`Bitcoin API HTTP ${res.status}`);
  return res.json();
}
export async function getBitcoinAccount(address: string): Promise<BitcoinAccount> {
  const account = await get<BitcoinAccount>(`/address/${address}`);
  const validStats = (s: BitcoinStats) => s && [s.tx_count,s.funded_txo_sum,s.spent_txo_sum].every(n=>Number.isSafeInteger(n)&&n>=0);
  if (account.address !== address || !validStats(account.chain_stats) || !validStats(account.mempool_stats)) throw new Error("Invalid Bitcoin account response");
  return account;
}
function validateTransactions(value: BitcoinTransaction[]): BitcoinTransaction[] {
  if (!Array.isArray(value) || value.some(tx=>!tx || !/^[a-f0-9]{64}$/.test(tx.txid) || !Array.isArray(tx.vin) || !Array.isArray(tx.vout) || !tx.status?.confirmed || !Number.isSafeInteger(tx.status.block_time) || tx.vout.some(v=>!Number.isSafeInteger(v.value)||v.value<0) || tx.vin.some(v=>v.prevout&&(!Number.isSafeInteger(v.prevout.value)||v.prevout.value<0)))) throw new Error("Invalid Bitcoin transaction response");
  return value;
}
export const BITCOIN_PAGE_SIZE = 25;

/** Confirmed transactions only, bounded by the requested page budget. */
export async function getBitcoinTransactions(address: string, pageLimit: 2 | 4 = 2, checkpoint?: (step: number, rows: BitcoinTransaction[], cursor: BitcoinHistoryCursor) => Promise<void>, resume?: BitcoinHistoryCursor, cutoff?: number, from?: number, onPageBudget?: () => void): Promise<BitcoinTransaction[]> {
  const transactions = resume ? [...validateTransactions(resume.transactions)] : [];
  if (resume && transactions.length) {
    // Re-check both ends of the retained window in case of a chain reorganisation.
    for (const index of new Set([0, transactions.length - 1])) {
      const tx = transactions[index];
      const status = await get<BitcoinTransaction["status"]>(`/tx/${tx.txid}/status`);
      if (!status.confirmed || status.block_time !== tx.status.block_time ||
          (tx.status.block_hash && status.block_hash !== tx.status.block_hash)) throw new Error("history_changed");
    }
  }
  const inWindow = (tx: BitcoinTransaction) => (cutoff === undefined || tx.status.block_time! * 1000 <= cutoff)
    && (from === undefined || tx.status.block_time! * 1000 >= from);
  if (resume?.done) {
    if (transactions.length === pageLimit * BITCOIN_PAGE_SIZE) onPageBudget?.();
    return transactions.filter(inWindow);
  }
  const seen = new Set(transactions.map(tx => tx.txid));
  const path = `/address/${address}/txs/chain`;
  for (let i = resume?.pages ?? 0; i < pageLimit; i++) {
    const cursor = transactions.at(-1)?.txid;
    const page = validateTransactions(await get<BitcoinTransaction[]>(cursor ? `${path}/${cursor}` : path));
    if (page.length > BITCOIN_PAGE_SIZE) throw new Error("Invalid Bitcoin page size");
    for (const tx of page) {
      if (seen.has(tx.txid)) throw new Error(resume ? "history_changed" : "Invalid Bitcoin transaction pagination");
      seen.add(tx.txid);
      transactions.push(tx);
    }
    const selected = transactions.filter(inWindow);
    if (i + 1 === pageLimit && page.length === BITCOIN_PAGE_SIZE) {
      onPageBudget?.();
      if (from === undefined ? selected.length < transactions.length : !selected.length) throw new Error("history_window_limit");
    }
    if (checkpoint) {
      // Retain only the inputs, outputs and block identity needed to reconstruct the address report.
      const compact = transactions.map(tx => ({
        txid: tx.txid,
        status: { confirmed: true, block_time: tx.status.block_time, block_hash: tx.status.block_hash },
        vin: tx.vin.map(input => ({ prevout: input.prevout && {
          value: input.prevout.value, scriptpubkey_address: input.prevout.scriptpubkey_address,
        } })),
        vout: tx.vout.map(output => ({ value: output.value, scriptpubkey_address: output.scriptpubkey_address })),
      }));
      await checkpoint(i + 1, selected, { chain: "bitcoin", pages: i + 1, transactions: compact,
        done: page.length < BITCOIN_PAGE_SIZE || i + 1 === pageLimit });
    }
    if (page.length < BITCOIN_PAGE_SIZE) break;
  }
  return transactions.filter(inWindow);
}
