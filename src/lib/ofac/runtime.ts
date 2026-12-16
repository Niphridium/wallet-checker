import "server-only";
import { unzipSync } from "fflate";
import type { Chain } from "@/lib/risk/types";
import { OFAC_META, ofacLookup, tronOfacEntries, type OfacEntry } from "@/lib/sources/ofac";
import { BITCOIN_OFAC_META, bitcoinOfacEntries, bitcoinOfacLookup } from "@/lib/sources/ofac-bitcoin";
import { storageClient, storageConfigured } from "@/lib/storage/server";
import { OFAC_URL, parseOfacXml, type OfacSnapshot } from "./parse";

let cache: { at: number; data: OfacSnapshot | null } | undefined;

export async function currentOfac(chain: Chain) {
  if (!cache || Date.now() - cache.at > 60000) {
    let data: OfacSnapshot | null = null;
    if (storageConfigured()) {
      try {
        const result = await storageClient().from("wallet_source_snapshots").select("payload").eq("id", "ofac").maybeSingle();
        if (result.error) throw result.error;
        data = result.data?.payload ?? null;
      } catch { /* Bundled snapshot remains available when storage is down. */ }
    }
    cache = { at: Date.now(), data };
  }
  const snapshot = cache.data;
  if (snapshot) {
    const entries = snapshot[chain];
    return {
      available: Date.now() - Date.parse(snapshot.fetchedAt) < 7 * 86400000,
      publishDate: snapshot.publishDate,
      count: Object.keys(entries).length,
      entries,
      lookup: (address: string): OfacEntry | undefined => entries[address],
    };
  }
  const meta = chain === "tron"
    ? { available: true, publishDate: OFAC_META.publishDate, count: OFAC_META.tronAddressCount }
    : BITCOIN_OFAC_META;
  // The fallback file's publication date cannot establish a recent successful refresh.
  return {
    ...meta,
    available: meta.available && !!meta.publishDate && Date.now() - Date.parse(meta.publishDate) < 7 * 86400000,
    entries: chain === "tron" ? tronOfacEntries : bitcoinOfacEntries,
    lookup: chain === "tron" ? ofacLookup : bitcoinOfacLookup,
  };
}

function checkCoverage(snapshot: OfacSnapshot, previous?: OfacSnapshot) {
  if (previous) {
    if (snapshot.publishDate < previous.publishDate) throw new Error("OFAC publication moved backwards");
    for (const chain of ["tron", "bitcoin"] as const) {
      if (Object.keys(snapshot[chain]).length < Object.keys(previous[chain]).length / 2) throw new Error("OFAC address count dropped unexpectedly");
    }
  }
  return snapshot;
}

async function officialSnapshot(previous?: OfacSnapshot) {
  const archiveUrl = new URL("SDN_XML.ZIP", OFAC_URL).href;
  try {
    const response = await fetch(archiveUrl, { cache: "no-store", signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`OFAC archive HTTP ${response.status}`);
    const maxArchiveBytes = 10_000_000;
    if (Number(response.headers.get("content-length")) > maxArchiveBytes) throw new Error("OFAC archive too large");
    const zip = new Uint8Array(await response.arrayBuffer());
    if (zip.length > maxArchiveBytes) throw new Error("OFAC archive too large");
    const files = unzipSync(zip, { filter: file => file.name === "SDN.XML" && file.originalSize > 0 && file.originalSize <= 50_000_000 });
    if (!files["SDN.XML"]) throw new Error("OFAC archive missing SDN.XML");
    const snapshot = await parseOfacXml(new TextDecoder("utf-8", { fatal: true }).decode(files["SDN.XML"]));
    return checkCoverage({ ...snapshot, sourceUrl: archiveUrl }, previous);
  } catch {
    const response = await fetch(OFAC_URL, { cache: "no-store", signal: AbortSignal.timeout(150000) });
    if (!response.ok) throw new Error(`OFAC HTTP ${response.status}`);
    if (Number(response.headers.get("content-length")) > 50000000) throw new Error("OFAC file too large");
    return checkCoverage(await parseOfacXml(await response.text()), previous);
  }
}

export async function refreshOfac(force = false) {
  const db = storageClient();
  const { data, error } = await db.from("wallet_source_snapshots").select("payload,fetched_at").eq("id", "ofac").maybeSingle();
  if (error) throw new Error("OFAC storage unavailable");
  if (!force && data && Date.now() - Date.parse(data.fetched_at) < 20 * 3600000) return { updated: false, publishDate: data.payload.publishDate };
  try {
    const snapshot = await officialSnapshot(data?.payload);
    const { error } = await db.from("wallet_source_snapshots").upsert({
      id: "ofac", payload: snapshot, fetched_at: snapshot.fetchedAt, last_attempt_at: snapshot.fetchedAt, last_error: null,
    });
    if (error) throw new Error("OFAC save failed");
    cache = { at: Date.now(), data: snapshot };
    return { updated: true, publishDate: snapshot.publishDate, tron: Object.keys(snapshot.tron).length, bitcoin: Object.keys(snapshot.bitcoin).length };
  } catch (e) {
    await db.from("wallet_source_snapshots")
      .update({ last_attempt_at: new Date().toISOString(), last_error: "Refresh failed; previous snapshot retained" }).eq("id", "ofac");
    throw e;
  }
}
