import type { BitcoinTransaction } from "@/lib/bitcoin/client";
import { describeBitcoinOutputs } from "../bitcoin/output-pattern";
import type { Counterparty, TransactionEvidence } from "./types";
export function bitcoinFacts(address: string, txs: BitcoinTransaction[]) {
  const evidence: TransactionEvidence[] = [];
  const map = new Map<string, Counterparty>();
  const transactionIndexes = new Map<string, number[]>();
  let received = 0, sent = 0;
  for (const tx of txs) {
    const inputs = tx.vin.map((v) => v.prevout).filter((v) => !!v);
    const inputAddresses = [...new Set(inputs.flatMap((v) => v?.scriptpubkey_address ? [v.scriptpubkey_address] : []))];
    const outputAddresses = [...new Set(tx.vout.flatMap((v) => v.scriptpubkey_address ? [v.scriptpubkey_address] : []))];
    const incoming = tx.vout.filter((v) => v.scriptpubkey_address === address).reduce((s, v) => s + v.value, 0);
    const outgoing = inputs.filter((v) => v?.scriptpubkey_address === address).reduce((s, v) => s + (v?.value ?? 0), 0);
    const net = incoming - outgoing;
    received += Math.max(0, net); sent += Math.max(0, -net);
    const time = tx.status.block_time ? tx.status.block_time * 1000 : undefined;
    const transaction: TransactionEvidence = { txId: tx.txid, timestamp: time, direction: net > 0 ? "incoming" : net < 0 ? "outgoing" : "self", amount: Math.abs(net) / 1e8, asset: "BTC", from: inputAddresses, to: outputAddresses, attribution: "utxo" };
    transaction.bitcoinOutputPattern = describeBitcoinOutputs(tx.vin.map(v => v.prevout?.scriptpubkey_address),
      tx.vout.map(v => ({ address: v.scriptpubkey_address, units: String(v.value) })));
    evidence.push(transaction);
    // Co-occurrence is not proof of a direct transfer. Aggregate only unambiguous single-input-address transactions.
    if (inputAddresses.length !== 1 || inputs.length !== tx.vin.length || inputs.some((v) => !v?.scriptpubkey_address)) continue;
    const edges = inputAddresses[0] === address
      ? tx.vout.filter((v) => v.scriptpubkey_address && v.scriptpubkey_address !== address).map((v) => ({ other: v.scriptpubkey_address!, value: v.value, incoming: false }))
      : incoming > 0 ? [{ other: inputAddresses[0], value: incoming, incoming: true }] : [];
    const counted = new Set<string>();
    transaction.transfers = [];
    for (const edge of edges) {
      transaction.transfers.push({
        from: edge.incoming ? edge.other : address,
        to: edge.incoming ? address : edge.other,
        amount: edge.value / 1e8,
      });
      let c = map.get(edge.other);
      if (!c) { c = { address: edge.other, inUsdt: 0, outUsdt: 0, btcIn: 0, btcOut: 0, txCount: 0, firstSeen: time ?? 0, lastSeen: time ?? 0, flags: [] }; map.set(edge.other, c); }
      if (edge.incoming) c.btcIn = (c.btcIn ?? 0) + edge.value / 1e8; else c.btcOut = (c.btcOut ?? 0) + edge.value / 1e8;
      if (!counted.has(edge.other)) {
        c.txCount++;
        counted.add(edge.other);
        const index = evidence.length - 1;
        const indexes = transactionIndexes.get(edge.other);
        if (indexes) indexes.push(index);
        else transactionIndexes.set(edge.other, [index]);
      }
      if (time) { c.firstSeen = c.firstSeen ? Math.min(c.firstSeen, time) : time; c.lastSeen = Math.max(c.lastSeen, time); }
    }
  }
  return { evidence, transactionIndexes, received: received / 1e8, sent: sent / 1e8, counterparties: [...map.values()].sort((a, b) => (b.btcIn ?? 0) + (b.btcOut ?? 0) - (a.btcIn ?? 0) - (a.btcOut ?? 0)) };
}
