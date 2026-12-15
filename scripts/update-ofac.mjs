#!/usr/bin/env node
/**
 * Обновление базы санкционных TRON-адресов из ОФИЦИАЛЬНОЙ выгрузки OFAC SDN.
 * Источник: https://www.treasury.gov/ofac/downloads/sdn.xml (публичные данные правительства США).
 *
 * Запуск: npm run update:ofac   → пишет data/ofac-tron.json
 * Либо:   node scripts/update-ofac.mjs ./sdn.xml  (из локального файла)
 */
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import bs58 from "bs58";
import { isValidBitcoinAddress } from "../src/lib/chains/bitcoin.ts";

const SOURCE_URL = "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.XML";
const OUT = new URL("../data/ofac-tron.json", import.meta.url);

const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const sha256 = (b) => createHash("sha256").update(b).digest();

function isValidTron(addr) {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(addr)) return false;
  try {
    const bytes = bs58.decode(addr);
    if (bytes.length !== 25 || bytes[0] !== 0x41) return false;
    const h = sha256(sha256(bytes.slice(0, 21)));
    return bytes.slice(21).every((b, i) => b === h[i]);
  } catch {
    return false;
  }
}

async function loadXml() {
  const local = process.argv[2];
  if (local) return readFile(local, "utf8");
  console.log(`Скачиваю ${SOURCE_URL} …`);
  const res = await fetch(SOURCE_URL, { signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`OFAC: HTTP ${res.status}`);
  return res.text();
}

const xml = await loadXml();
const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true });
const doc = parser.parse(xml).sdnList;
if (!doc?.sdnEntry || !xml.trimEnd().endsWith("</sdnList>")) throw new Error("Incomplete or invalid OFAC XML; existing data preserved");

const publishDate = doc.publshInformation?.Publish_Date ?? null; // MM/DD/YYYY
const addresses = {};
const bitcoinAddresses = {};
const chainCounts = {};
let skipped = 0;

for (const e of asArray(doc.sdnEntry)) {
  const ids = asArray(e.idList?.id).filter((i) => String(i.idType ?? "").startsWith("Digital Currency Address"));
  if (!ids.length) continue;
  const name = [e.firstName, e.lastName].filter(Boolean).join(" ").trim();
  const aliases = [...new Set(asArray(e.akaList?.aka).map(entry => [entry.firstName, entry.lastName].filter(Boolean).join(" ").trim()).filter(alias => alias && alias !== name))];
  const names = aliases.length ? { name, aliases } : { name };
  const programs = asArray(e.programList?.program).map(String);
  for (const id of ids) {
    const currency = String(id.idType).replace("Digital Currency Address - ", "");
    const addr = String(id.idNumber ?? "").trim();
    chainCounts[currency] = (chainCounts[currency] ?? 0) + 1;
    if (currency === "XBT" || currency === "BTC") {
      if (await isValidBitcoinAddress(addr)) bitcoinAddresses[/^bc1/i.test(addr) ? addr.toLowerCase() : addr] = { ...names, uid: Number(e.uid), sdnType: e.sdnType ?? null, programs, currencies: [currency] };
      else skipped++;
    }
    if (!addr.startsWith("T")) continue;
    if (!isValidTron(addr)) { skipped++; continue; }
    const prev = addresses[addr];
    if (prev) {
      if (!prev.currencies.includes(currency)) prev.currencies.push(currency);
      continue;
    }
    addresses[addr] = { ...names, uid: Number(e.uid), sdnType: e.sdnType ?? null, programs, currencies: [currency] };
  }
}

const [m, d, y] = (publishDate ?? "").split("/");
const out = {
  source: "OFAC SDN List (U.S. Treasury)",
  sourceUrl: SOURCE_URL,
  publishDate: y ? `${y}-${m}-${d}` : null,
  fetchedAt: new Date().toISOString(),
  tronAddressCount: Object.keys(addresses).length,
  allCryptoAddressesByCurrency: chainCounts,
  addresses,
};
await writeFile(OUT, JSON.stringify(out, null, 1) + "\n");
await writeFile(new URL("../data/ofac-bitcoin.json", import.meta.url), JSON.stringify({ ...out, tronAddressCount: undefined, count: Object.keys(bitcoinAddresses).length, addresses: bitcoinAddresses }, null, 1) + "\n");
console.log(`Готово: ${out.tronAddressCount} TRON-адресов (публикация ${out.publishDate}), пропущено невалидных: ${skipped}`);
