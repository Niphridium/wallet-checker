import "server-only";
export interface BitcoinStats { tx_count: number; funded_txo_sum: number; spent_txo_sum: number }
export interface BitcoinAccount { address: string; chain_stats: BitcoinStats; mempool_stats: BitcoinStats }
export interface BitcoinTransaction {
  txid: string;
  vin: { prevout?: { scriptpubkey_address?: string; value: number } | null }[];
  vout: { scriptpubkey_address?: string; value: number }[];
  status: { confirmed: boolean; block_time?: number };
}
const BASE = process.env.BITCOIN_API_URL || "https://blockstream.info/api";
async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Bitcoin API HTTP ${res.status}`);
  return res.json() as Promise<T>;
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
/** Confirmed transactions only: 2 pages, bounded to 50 transactions. */
export async function getBitcoinTransactions(address: string): Promise<BitcoinTransaction[]> {
  const first = validateTransactions(await get<BitcoinTransaction[]>(`/address/${address}/txs/chain`));
  if (first.length < 25) return first;
  const second = validateTransactions(await get<BitcoinTransaction[]>(`/address/${address}/txs/chain/${first.at(-1)!.txid}`));
  return first.concat(second).slice(0, 50);
}
