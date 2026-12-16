import "server-only";
import { createHash } from "node:crypto";
import { zipSync, type Zippable } from "fflate";
import type { Lang } from "@/lib/i18n";
import { storageClient } from "@/lib/storage/server";
import { auditDetail, auditHashInput, type AuditRow } from "@/core/audit/model";
import { readAudit } from "@/core/audit/server";
import type { CaseDecision } from "@/core/cases/decision";
import type { CaseView } from "./model";
import { buildDossier, dossierCsv } from "./dossier";
import { fromEvidence } from "./dossier-collections";
import { caseRuns, RUN_PROOF_FILE, type RunProof } from "@/core/evidence/run";
import { runProof } from "@/core/evidence/run-server";

const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const json = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");

/**
 * What ties a package of schema 4 to the journal (01-core-cases.md, «Пакет и проверка без сети»; ADR-005): the exact
 * text of the version whose SHA-256 the database keeps, and rows of this case only, up to the newest one when the
 * package is built: the head. Rows of other cases, with their numbers, actions and times, stay out of a file that may
 * be shared (security review of C1, F2). The export row comes after the build and holds the sums of the package (F5).
 * Each package is built anew, so it shows the decision of the case at export time.
 */
export type PackageProof = { owner: string; versionText: string; versionSha256: string; rows: AuditRow[]; runs: RunProof | null };

/** The row that saved a version. Versions are saved in order, so the search stops at an older one: then there is none. */
async function savingRow(owner: string, object: { kind: "case"; id: string }, version: number) {
  for (let before: number | undefined; ;) {
    const page = await readAudit(owner, { object, action: "case.version", before, limit: 500 });
    for (const row of page) {
      const saved = auditDetail(row).version;
      if (saved === version) return row;
      if (typeof saved === "number" && saved < version) return undefined;
    }
    if (page.length < 500) return undefined;
    before = page.at(-1)!.seq;
  }
}

/** Rows of the case this package shows: the newest 500, the decision row and the row that saved this version, oldest first. */
export async function readPackageProof(owner: string, view: CaseView, close?: AuditRow): Promise<PackageProof> {
  const { data, error } = await storageClient().from("wallet_case_versions").select("document_text:document::text,sha256")
    .eq("case_id", view.item.id).eq("version", view.version).maybeSingle();
  if (error || !data) throw new Error("Case version unavailable");
  const object = { kind: "case" as const, id: view.item.id };
  const recent = await readAudit(owner, { object, limit: 500 });
  const saved = recent.find(row => row.action === "case.version" && auditDetail(row).version === view.version)
    ?? await savingRow(owner, object, view.version);
  const rows = new Map([...recent, ...(close ? [close] : []), ...(saved ? [saved] : [])].map(row => [row.seq, row]));
  // The scheme runs the version cites: the texts of their segments and versions (02-decisions.md «Доказательство run»).
  // Only texts go in, never journal rows of the runs: the package keeps rows of this case only.
  const runs = caseRuns(view.document);
  return { owner, versionText: data.document_text, versionSha256: data.sha256, rows: [...rows.values()].sort((a, b) => a.seq - b.seq),
    runs: runs.length ? await runProof(owner, runs) : null };
}

/**
 * A journal row that does not give its stored sum, or a closed decision whose row is not in the package: the package
 * would not verify, so it is not built. A version text that no longer gives its sum is refused after the build, when
 * the export row is written (log_case_export).
 */
function proofHolds({ owner, rows }: PackageProof, decision: CaseDecision) {
  const sha = (text: string) => digest(Buffer.from(text));
  const decided = decision.status === "closed" && decision.disposition !== "not_recorded";
  return rows.every(row => sha(row.detail) === row.detail_sha256 && sha(auditHashInput(row, owner)) === row.hash)
    && (!decided || rows.some(row => row.seq === decision.seq));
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
  if (!proofHolds(proof, dossier.decision)) throw new RangeError("package_proof");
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
  const head = proof.rows.at(-1);
  const manifest = json({ ...identity, schema: 4, calculator: "case-history-units-v1", savedAt: dossier.versionCreatedAt,
    scope: "saved-case", versionSha256: proof.versionSha256, auditHead: head ? { seq: head.seq, hash: head.hash } : null,
    files: Object.entries(files).map(([name, bytes]) => ({name, size: bytes.length, sha256: digest(bytes)})) });
  files["manifest.json"] = manifest;
  const archive = Buffer.from(packZip(files));
  if (archive.length > 4 * 1024 * 1024) throw new RangeError("package_size");
  return { bytes: archive, manifestHash: digest(manifest), archiveHash: digest(archive) };
}

/** The levels an entry of a package is packed at, in turn: 0 stores it. */
const LEVELS = [6, 9, 0] as const;

/**
 * The package as a ZIP whose only local header signatures are those its central directory points at: the offline
 * verifier refuses any other, because ditto (Archive Utility) would open it as an entry (review F1). Packed bytes hold
 * one by chance, about once in 4 GiB; then the entry that holds it is packed again at the next level, and stored last.
 * Stored JSON never holds one. If no level avoids it, the package is not built ("package_layout").
 */
function packZip(files: Record<string, Uint8Array>) {
  const levels = new Map<string, number>();
  for (;;) {
    const input: Zippable = {};
    for (const [name, bytes] of Object.entries(files)) input[name] = [bytes, { level: LEVELS[levels.get(name) ?? 0] }];
    const archive = zipSync(input, { mtime: new Date(2000, 0, 1) });
    const stray = strayEntry(archive);
    if (stray === undefined) return archive;
    const next = (levels.get(stray) ?? 0) + 1;
    if (next === LEVELS.length) throw new RangeError("package_layout");
    levels.set(stray, next);
  }
}

/** The name of the entry whose bytes hold a local header signature where no entry starts, in a ZIP that fflate wrote. */
function strayEntry(archive: Uint8Array) {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength), end = archive.length - 22;
  const start = view.getUint32(end + 16, true), entries: [number, string][] = [];
  for (let at = start; at < end; at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)) {
    entries.push([view.getUint32(at + 42, true), Buffer.from(archive.subarray(at + 46, at + 46 + view.getUint16(at + 28, true))).toString()]);
  }
  for (let i = 0; i + 4 <= start; i++) {
    if (archive[i] !== 0x50 || view.getUint32(i, true) !== 0x04034b50 || entries.some(([offset]) => offset === i)) continue;
    return entries.filter(([offset]) => offset < i).at(-1)?.[1];
  }
}
