import "server-only";
import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import type { Lang } from "@/lib/i18n";
import { storageClient } from "@/lib/storage/server";
import { auditHashInput, type AuditHead, type AuditRow } from "@/core/audit/model";
import { readAudit } from "@/core/audit/server";
import type { CaseView } from "./model";
import { buildDossier, dossierCsv } from "./dossier";
import { fromEvidence } from "./dossier-collections";
import { caseRuns, RUN_PROOF_FILE, type RunProof } from "@/core/evidence/run";
import { runProof } from "@/core/evidence/run-server";

const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const json = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");

/**
 * What ties a package of schema 4 to the journal (01-core-cases.md, «Пакет и проверка без сети»; ADR-005): the exact
 * text of the version whose SHA-256 the database keeps, the journal rows of the case up to this export, and the row of
 * this export as the head. Each package is built anew, so it shows the decision of the case at export time.
 */
export type PackageProof = { owner: string; versionText: string; versionSha256: string; rows: AuditRow[]; head: AuditHead; runs: RunProof | null };

/** Rows of the case this package shows: the newest 500 up to the head and the decision row, oldest first. */
export async function readPackageProof(owner: string, view: CaseView, head: AuditHead, close?: AuditRow): Promise<PackageProof> {
  const { data, error } = await storageClient().from("wallet_case_versions").select("document_text:document::text,sha256")
    .eq("case_id", view.item.id).eq("version", view.version).maybeSingle();
  if (error || !data) throw new Error("Case version unavailable");
  const recent = await readAudit(owner, { object: { kind: "case", id: view.item.id }, limit: 500 });
  const rows = new Map([...recent, ...(close ? [close] : [])].filter(row => row.seq <= head.seq).map(row => [row.seq, row]));
  // The scheme runs the version cites: the texts of their segments and versions (02-decisions.md «Доказательство run»).
  const runs = caseRuns(view.document);
  return { owner, versionText: data.document_text, versionSha256: data.sha256, rows: [...rows.values()].sort((a, b) => a.seq - b.seq), head,
    runs: runs.length ? await runProof(owner, runs) : null };
}

/** A version text or a journal row that does not give its stored sum: the package would not verify, so it is not built. */
function proofHolds({ owner, versionText, versionSha256, rows, head }: PackageProof) {
  const sha = (text: string) => digest(Buffer.from(text));
  const last = rows.at(-1);
  return sha(versionText) === versionSha256 && last?.seq === head.seq && last.hash === head.hash
    && rows.every(row => sha(row.detail) === row.detail_sha256 && sha(auditHashInput(row, owner)) === row.hash);
}

/**
 * A package carries the exact text of its version, so a version with personal list matches is not packed (C-33). Since
 * C1 the database refuses such a version (WC422); this keeps any older one out of a file too.
 */
function holdsPersonalMatches(versionText: string) {
  const checks: unknown = (JSON.parse(versionText) as { deepChecks?: unknown }).deepChecks;
  return Array.isArray(checks) && checks.some(check => check && typeof check === "object" && "personalMatches" in check);
}

export function createCasePackage(view: CaseView, dossier: ReturnType<typeof buildDossier>, pdf: Uint8Array, lang: Lang, proof: PackageProof) {
  if (!proofHolds(proof)) throw new RangeError("package_proof");
  if (holdsPersonalMatches(proof.versionText)) throw new RangeError("package_personal");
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
    const entries = proofs.map(({ raw, ...receipt }) => {
      const bytes = Buffer.from(raw);
      const file = `receipt-${digest(bytes)}.json`;
      files[file] = bytes;
      return { ...receipt, file };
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
  files["version.json"] = Buffer.from(proof.versionText);
  files["audit.json"] = json({ ...identity, ownerId: proof.owner, rows: proof.rows });
  if (proof.runs) files[RUN_PROOF_FILE] = json({ ...identity, ...proof.runs });
  if (Object.values(files).reduce((n, bytes) => n + bytes.length, 0) > 100 * 1024 * 1024) throw new RangeError("package_size");
  const manifest = json({ ...identity, schema: 4, calculator: "case-history-units-v1", savedAt: dossier.versionCreatedAt,
    scope: "saved-case", versionSha256: proof.versionSha256, auditHead: proof.head,
    files: Object.entries(files).map(([name, bytes]) => ({name, size: bytes.length, sha256: digest(bytes)})) });
  files["manifest.json"] = manifest;
  const archive = Buffer.from(zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) }));
  if (archive.length > 4 * 1024 * 1024) throw new RangeError("package_size");
  return { bytes: archive, manifestHash: digest(manifest), archiveHash: digest(archive) };
}
