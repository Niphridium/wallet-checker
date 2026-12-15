import "server-only";
import { z } from "zod";
import { getBitcoinTransaction } from "@/lib/bitcoin/client";
import { currentOfac } from "@/lib/ofac/runtime";
import type { Chain } from "@/lib/risk/types";
import { decodeNativeTransfer, hexToTron, tronFetch, USDT_CONTRACT } from "@/lib/tron/client";
import { transactionHash, type TransactionAnalysis, type TransactionDetails } from "./model";

const integer = z.number().int().nonnegative();
const hash = z.string().regex(transactionHash).transform(value => value.toLowerCase());
const btcOutput = z.object({
  scriptpubkey_address: z.string().regex(/^[A-Za-z0-9]{14,90}$/).nullish(),
  value: integer.max(2_100_000_000_000_000),
}).transform(({ scriptpubkey_address, value }) => ({
  address: scriptpubkey_address ?? null, units: String(value),
}));
const btcTransaction = z.object({
  txid: hash, fee: integer,
  vin: z.array(z.object({ is_coinbase: z.boolean().optional(), prevout: btcOutput.nullish() })).min(1),
  vout: z.array(btcOutput).min(1),
  status: z.discriminatedUnion("confirmed", [
    z.object({ confirmed: z.literal(false) }),
    z.object({ confirmed: z.literal(true), block_time: integer.positive().max(8.64e12), block_height: integer }),
  ]),
});

async function bitcoinDetails(txId: string): Promise<TransactionDetails | null> {
  const reply = await getBitcoinTransaction(txId);
  if (reply === undefined) return null;
  const tx = btcTransaction.parse(reply);
  if (tx.txid !== txId) throw new Error("Bitcoin provider returned another transaction");
  return {
    chain: "bitcoin", txId, status: tx.status.confirmed ? "confirmed" : "pending",
    ...(tx.status.confirmed && { block: tx.status.block_height, timestamp: tx.status.block_time * 1000 }),
    feeUnits: String(tx.fee),
    inputs: tx.vin.map(input => input.is_coinbase ? { kind: "coinbase" }
      : input.prevout ? { kind: "previous_output", ...input.prevout } : { kind: "unknown" }),
    outputs: tx.vout,
  };
}

const tronBody = z.object({
  txID: hash,
  raw_data: z.object({ contract: z.array(z.object({
    type: z.string(), parameter: z.object({ value: z.unknown() }).optional(),
  })).min(1) }),
}).passthrough();
const tronReceipt = z.object({
  id: hash, blockNumber: integer, blockTimeStamp: integer.positive().max(8.64e15),
  fee: integer.optional(), result: z.string().optional(),
  receipt: z.object({ result: z.string().optional() }).optional(),
  log: z.array(z.object({ address: z.string(), topics: z.array(z.string()), data: z.string().optional() })).optional(),
}).passthrough();
const transferTopic = "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const addressWord = /^0{24}[a-f\d]{40}$/i;
const abiWord = /^[a-f\d]{64}$/i;

function tronReply<S extends z.ZodType<{ id?: string; txID?: string }>>(reply: unknown, schema: S, txId: string): z.output<S> | null {
  if (reply !== null && typeof reply === "object" && !Array.isArray(reply) && !Object.keys(reply).length) return null;
  const parsed = schema.parse(reply);
  if ((parsed.id ?? parsed.txID) !== txId || "Error" in parsed || "error" in parsed || ("success" in parsed && parsed.success === false)) {
    throw new Error("Invalid TRON transaction response");
  }
  return parsed;
}

async function tronDetails(txId: string): Promise<TransactionDetails | null> {
  const signal = AbortSignal.timeout(20_000);
  const init = { method: "POST", body: JSON.stringify({ value: txId }), signal };
  const [bodyReply, receiptReply] = await Promise.all([
    tronFetch<unknown>("/walletsolidity/gettransactionbyid", init),
    tronFetch<unknown>("/walletsolidity/gettransactioninfobyid", init),
  ]);
  const tx = tronReply(bodyReply, tronBody, txId);
  const receipt = tronReply(receiptReply, tronReceipt, txId);
  if (!tx && !receipt) {
    const latest = tronReply(await tronFetch<unknown>("/wallet/gettransactionbyid", init), tronBody, txId);
    return latest ? { chain: "tron", txId, status: "pending", transfers: [] } : null;
  }
  const transfers: Extract<TransactionDetails, { chain: "tron" }>["transfers"] = [];
  if (!tx || !receipt) return { chain: "tron", txId, status: "unknown", transfers };

  const contracts = tx.raw_data.contract;
  const contractResult = receipt.receipt?.result;
  const failed = receipt.result === "FAILED" || Boolean(contractResult && contractResult !== "SUCCESS" && contractResult !== "DEFAULT");
  const callsContract = contracts.some(contract => contract.type === "TriggerSmartContract" || contract.type === "CreateSmartContract");
  const status = failed ? "failed" : callsContract && contractResult !== "SUCCESS" ? "unknown" : "confirmed";
  if (status === "confirmed") {
    for (const [contractIndex, contract] of contracts.entries()) {
      if (contract.type !== "TransferContract") continue;
      transfers.push({ asset: "TRX", ...decodeNativeTransfer(contract.parameter?.value), contractIndex });
    }
    for (const [eventIndex, log] of (receipt.log ?? []).entries()) {
      if (log.topics[0]?.toLowerCase() !== transferTopic || !/^(?:41)?[a-f\d]{40}$/i.test(log.address)
        || hexToTron(log.address) !== USDT_CONTRACT) continue;
      const [, from, to] = log.topics;
      if (!addressWord.test(from) || !addressWord.test(to) || !log.data || !abiWord.test(log.data)) {
        throw new Error("Invalid USDT transfer log");
      }
      transfers.push({ asset: "USDT", from: hexToTron(from), to: hexToTron(to), units: BigInt(`0x${log.data}`).toString(), eventIndex });
    }
  }
  return { chain: "tron", txId, status, block: receipt.blockNumber, timestamp: receipt.blockTimeStamp,
    ...(receipt.fee !== undefined && { feeUnits: String(receipt.fee) }), transfers };
}

export async function analyzeTransaction(chain: Chain, txId: string): Promise<TransactionAnalysis | null> {
  const transaction = await (chain === "bitcoin" ? bitcoinDetails(txId) : tronDetails(txId));
  if (!transaction) return null;
  const addresses = transaction.chain === "tron"
    ? transaction.transfers.flatMap(transfer => [transfer.from, transfer.to])
    : [...transaction.inputs.flatMap(input => input.kind === "previous_output" ? [input.address] : []),
      ...transaction.outputs.map(output => output.address)];
  const ofac = await currentOfac(chain).catch(() => null);
  const matches = [...new Set(addresses)].flatMap(address => {
    if (!address || !ofac) return [];
    const match = ofac.lookup(address);
    return match ? [{ address, uid: match.uid, name: match.name }] : [];
  });
  return { transaction, screening: { available: Boolean(ofac?.available), publishDate: ofac?.publishDate ?? null, matches } };
}
