import { readFile, writeFile } from "node:fs/promises";
import { isValidBitcoinAddress } from "../src/lib/chains/bitcoin.ts";

const raw = JSON.parse(await readFile(new URL('../data/services-bitcoin.json', import.meta.url), 'utf8'));
const groups = [], groupIds = new Map(), addresses = {};
let invalid = 0;
for (const [input, labels] of Object.entries(raw.addresses)) {
  if (!await isValidBitcoinAddress(input)) { invalid++; continue; }
  const address = /^bc1/i.test(input) ? input.toLowerCase() : input;
  const ids = labels.map(label => {
    const key = JSON.stringify(label);
    if (!groupIds.has(key)) {
      groupIds.set(key, groups.length);
      groups.push(label);
    }
    return groupIds.get(key);
  });
  addresses[address] = [...new Set([...(addresses[address] ?? []), ...ids])];
}
await writeFile(new URL('../data/services-bitcoin-index.json', import.meta.url), JSON.stringify({ importedAt: raw.importedAt, groups, addresses }));
console.log(JSON.stringify({ valid: Object.keys(addresses).length, invalid }));
