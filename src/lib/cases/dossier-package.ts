import "server-only";
import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import type { Lang } from "@/lib/i18n";
import { storageClient } from "@/lib/storage/server";
import type { CaseView } from "./model";
import { buildDossier, dossierCsv } from "./dossier";
import { fromEvidence, readDossierCollections } from "./dossier-collections";

const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const json = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
const columns = "archive_base64,archive_sha256,manifest_sha256";

export function createCasePackage(view: CaseView, dossier: ReturnType<typeof buildDossier>, pdf: Uint8Array, lang: Lang) {
  const checks = [
    ...(dossier.collections ?? []).filter(run => run.state === "stopped").map(run => ({
      id: run.id, chain: run.chain, address: run.address, state: run.state, ...(run.historyPeriod && { period: run.historyPeriod }), rows: run.rows,
    })),
    ...(view.document.deepChecks ?? []).map(report => ({
      id: report.id, chain: report.chain, address: report.address, state: report.complete ? "complete" : "partial",
      ...(report.historyPeriod && { period: report.historyPeriod }), rows: report.evidence?.map(fromEvidence) ?? null,
    })),
  ];
  const totals = checks.map(check => {
    if (!check.rows) return { id: check.id, totals: null };
    const units = { incoming: BigInt(0), outgoing: BigInt(0), self: BigInt(0) };
    for (const row of check.rows) units[row.direction] += BigInt(row.amountUnits);
    return { id: check.id, totals: { count: check.rows.length, incoming: String(units.incoming),
      outgoing: String(units.outgoing), self: String(units.self) } };
  });
  const identity = { caseId: dossier.caseId, version: dossier.version, lang };
  const files: Record<string, Uint8Array> = {
    "dossier.pdf": pdf, "dossier.json": json(dossier), "dossier.csv": Buffer.from(dossierCsv(dossier, lang)),
    "history.json": json({ ...identity, checks }),
    "metrics.json": json({ ...identity, nodes: dossier.graph.nodes.length, edges: dossier.graph.edges.length,
      paths: dossier.paths.length, checks: totals }),
  };
  const proofs = view.document.tronReceipts ?? [];
  if (proofs.length) {
    const entries = proofs.map(({ raw, ...proof }) => {
      const bytes = Buffer.from(raw);
      const file = `receipt-${digest(bytes)}.json`;
      files[file] = bytes;
      return { ...proof, file };
    });
    files["receipts.json"] = json({ ...identity, decoder: "tron-usdt-log-v1", source: "https://api.trongrid.io/walletsolidity/gettransactioninfobyid", entries });
  }
  const eventsWithReceipt = dossier.transferDecisions?.filter(row => row.match?.receiptHash) ?? [];
  if (eventsWithReceipt.length) {
    const sources: Record<string, string> = {};
    for (const row of eventsWithReceipt) {
      const raw = view.document.eventReceiptSources?.[row.txId];
      if (!raw || digest(Buffer.from(raw)) !== row.match!.receiptHash) throw new Error("Saved event receipt checksum mismatch");
      sources[row.txId] = raw;
    }
    files["event-receipts.json"] = json({ ...identity, decoder: "tron-usdt-log-v1", sources });
  }
  if (Object.values(files).reduce((n, bytes) => n + bytes.length, 0) > 100 * 1024 * 1024) throw new RangeError("package_size");
  const manifest = json({ ...identity, schema: eventsWithReceipt.length ? 3 : proofs.length ? 2 : 1, calculator: "case-history-units-v1", savedAt: dossier.versionCreatedAt,
    scope: "saved-case", files: Object.entries(files).map(([name, bytes]) => ({name, size: bytes.length, sha256: digest(bytes)})) });
  files["manifest.json"] = manifest;
  const archive = Buffer.from(zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) }));
  if (archive.length > 4 * 1024 * 1024) throw new RangeError("package_size");
  return { archive_base64: archive.toString("base64"), manifest_sha256: digest(manifest), archive_sha256: digest(archive) };
}

// The caller has read this exact case version through the signed owner's case route.
export async function frozenCasePackage(owner: string, view: CaseView, lang: Lang,
  render: (dossier: ReturnType<typeof buildDossier>) => Promise<Uint8Array>) {
  const table = () => storageClient().from("wallet_case_packages");
  const key = { case_id: view.item.id, version: view.version, lang };
  async function read() {
    const { data, error } = await table().select(columns).match(key).maybeSingle();
    if (error) throw error;
    return data;
  }
  let stored = await read();
  if (!stored) {
    const dossier = buildDossier(view, await readDossierCollections(owner, view));
    const candidate = createCasePackage(view, dossier, await render(dossier), lang);
    const { error } = await table().insert({ ...key, ...candidate });
    // WC413: the owner's storage budget is full. Storing the package is best-effort; the owner still gets it.
    if (error && error.code !== "23505" && error.code !== "WC413") throw error;
    stored = error?.code === "23505" ? await read() : candidate;
  }
  if (!stored) throw new Error("Package unavailable");
  const bytes = Buffer.from(stored.archive_base64, "base64");
  if (digest(bytes) !== stored.archive_sha256) throw new Error("Stored package checksum mismatch");
  return { bytes, archiveHash: stored.archive_sha256 as string, manifestHash: stored.manifest_sha256 as string };
}
