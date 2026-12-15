/* Decoder shared with the downloadable offline verifier. Operates only on supplied data. */
async function matchTronReceipt(raw, txId, address, rows) {
  const receipt = JSON.parse(raw);
  const requireMatch = condition => { if (!condition) throw new Error("receipt_mismatch"); };
  requireMatch(/^[a-f0-9]{64}$/.test(txId) && typeof receipt?.id === "string" && receipt.id.toLowerCase() === txId);
  requireMatch(!("error" in receipt) && !("Error" in receipt) && receipt.success !== false);
  requireMatch((receipt.result === undefined || receipt.result === "SUCESS" || receipt.result === "SUCCESS") &&
    receipt.receipt?.result === "SUCCESS" && Number.isSafeInteger(receipt.blockNumber) && receipt.blockNumber >= 0 &&
    Number.isSafeInteger(receipt.blockTimeStamp) && receipt.blockTimeStamp > 0 && Array.isArray(receipt.log));
  const topic = "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const contract = "a614f803b6fd780986a42c78ec9c7f77e6ded13c";
  const logs = [];
  for (const [index, log] of receipt.log.entries()) {
    if (typeof log?.address !== "string" || ![contract, "41" + contract].includes(log.address.toLowerCase()) ||
        log.topics?.[0]?.toLowerCase() !== topic) continue;
    requireMatch(Array.isArray(log.topics) && log.topics.length === 3 && log.topics.slice(1).every(word => /^0{24}[a-f\d]{40}$/i.test(word)) &&
      typeof log.data === "string" && /^[a-f\d]{64}$/i.test(log.data));
    logs.push({ index, from: log.topics[1].slice(24).toLowerCase(), to: log.topics[2].slice(24).toLowerCase(), units: BigInt("0x" + log.data).toString() });
  }
  const bodies = new Map();
  async function body(value) {
    if (bodies.has(value)) return bodies.get(value);
    requireMatch(typeof value === "string" && /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value));
    const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    let number = 0n;
    for (const ch of value) number = number * 58n + BigInt(alphabet.indexOf(ch));
    const hex = number.toString(16);
    requireMatch(hex.length === 50 && hex.startsWith("41"));
    const bytes = Uint8Array.from(hex.slice(0, 42).match(/../g), pair => parseInt(pair, 16));
    const sha = buffer => crypto.subtle.digest("SHA-256", buffer);
    const checksum = new Uint8Array(await sha(await sha(bytes))).slice(0, 4);
    requireMatch(Array.from(checksum, byte => byte.toString(16).padStart(2,"0")).join("") === hex.slice(42));
    const result = hex.slice(2,42);
    bodies.set(value, result);
    return result;
  }
  requireMatch(rows.length > 0);
  const indexes = [];
  for (const row of rows) {
    requireMatch(row.txId === txId && (row.from === address || row.to === address) &&
      row.direction === (row.from === row.to ? "self" : row.from === address ? "outgoing" : "incoming") &&
      (row.timestamp === undefined || row.timestamp === receipt.blockTimeStamp));
    const from = await body(row.from), to = await body(row.to);
    const matches = logs.filter(log => (row.eventIndex === undefined || row.eventIndex === log.index) &&
      log.from === from && log.to === to && log.units === row.amountUnits);
    requireMatch(matches.length === 1 && !indexes.includes(matches[0].index));
    indexes.push(matches[0].index);
  }
  return { block: receipt.blockNumber, indexes };
}
if (typeof module !== "undefined") module.exports = { matchTronReceipt };
