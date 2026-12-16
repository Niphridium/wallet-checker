import { createHash } from "node:crypto";
import { renderToBuffer } from "@react-pdf/renderer";
import { createCasePackage, readPackageProof } from "@/lib/cases/dossier-package";
import { z } from "zod";
import { readDossierCollections } from "@/lib/cases/dossier-collections";
import { buildDossier, dossierCsv, dossierFilename, DOSSIER_FORMATS } from "@/lib/cases/dossier";
import { ownerRoute, privateJson } from "@/lib/api/owner-route";
import { readCase } from "@/lib/cases/server";
import { CaseDossierDocument } from "@/lib/pdf/CaseDossierDocument";
import { graphXlsx, GRAPH_XLSX_TYPE } from "@/lib/risk/graph-xlsx";
import { logCaseExport, readAudit, type ExportSums } from "@/core/audit/server";
import { caseDecision, caseHeader, decisionRows } from "@/core/cases/decision";
import { nodeMarkSheet } from "@/core/cases/desk-sheet";
import { GRAPH_REPORT_FORMAT, graphReportFilename } from "@/core/cases/graph-report";
import { graphReportContent, GraphReportDocument } from "@/core/cases/GraphReportDocument";
import { taskSignalLines, taskSignalSheet } from "@/core/tasks/dossier";
import { caseTasks } from "@/core/tasks/server";
import { runSheet } from "@/core/evidence/run";

const query = z.object({
  version: z.string().regex(/^[1-9][0-9]{0,9}$/).transform(Number).pipe(z.number().max(2_147_483_647)),
  // GRAPH_REPORT_FORMAT: the report inside the graph (wave G2, ADR-046), a PDF of one saved version at the owner level.
  format: z.union([z.enum(DOSSIER_FORMATS), z.literal(GRAPH_REPORT_FORMAT)]),
  lang: z.enum(["ru", "en"]).catch("en"),
});

type Built = { bytes: Uint8Array<ArrayBuffer>; type: string; sums: ExportSums; headers?: Record<string, string> };
const file = (bytes: Uint8Array<ArrayBuffer>, type: string): Built =>
  ({ bytes, type, sums: { fileSha256: createHash("sha256").update(bytes).digest("hex") } });

async function exportDossier(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const search = new URL(request.url).searchParams;
  const parsed = query.safeParse({ version: search.get("version"), format: search.get("format"), lang: search.get("lang") });
  return ownerRoute(request, { path: "/api/cases/[id]/dossier", action: parsed.data?.format }, async owner => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return privateJson({ error: "not_found" }, 404);
    if (!parsed.success) return privateJson({ error: "invalid_case" }, 400);
    const { version, format, lang } = parsed.data;
    if ((format === "zip") !== (request.method === "POST")) return privateJson({ error: "method" }, 405);
    const view = await readCase(owner, id, version, false);
    if (!view) return privateJson({ error: "not_found" }, 404);
    // Every format shows the case as it is now: the header and, when closed, its decision row (core test 7).
    const header = caseHeader(view.item);
    const [close] = header.status === "closed" ? await readAudit(owner, { object: { kind: "case", id }, action: "case.close", limit: 1 }) : [];
    const decision = caseDecision(header, close);
    // The tasks linked to the case now, like the decision: their titles and reasons are printed as written (core test 11).
    // The report inside the graph prints none of them, so it reads none.
    const tasks = format === GRAPH_REPORT_FORMAT ? [] : await caseTasks(owner, id);
    let built: Built;
    if (format === GRAPH_REPORT_FORMAT) {
      // Built from the version text alone: no collections are read, so no personal list match can reach it (TA-3).
      built = file(new Uint8Array(await renderToBuffer(GraphReportDocument({ content: graphReportContent(view, lang, decision) }))), "application/pdf");
    } else if (format === "zip") {
      try {
        const dossier = buildDossier(view, await readDossierCollections(owner, view), decision, tasks);
        const proof = await readPackageProof(owner, view, close);
        const pkg = createCasePackage(view, dossier, await renderToBuffer(CaseDossierDocument({ dossier, lang })), lang, proof);
        built = { bytes: new Uint8Array(pkg.bytes), type: "application/zip",
          sums: { manifestSha256: pkg.manifestHash, archiveSha256: pkg.archiveHash },
          headers: { "X-Manifest-SHA256": pkg.manifestHash, "X-Archive-SHA256": pkg.archiveHash } };
      } catch (error) {
        if (error instanceof RangeError && error.message === "package_size") return privateJson({ error: "package_size" }, 413);
        if (error instanceof RangeError && error.message === "package_proof") return privateJson({ error: "audit_mismatch" }, 409);
        if (error instanceof RangeError && error.message === "package_personal") return privateJson({ error: "case_personal_data" }, 409);
        if (error instanceof RangeError && error.message === "package_layout") return privateJson({ error: "package_layout" }, 409);
        // A scheme run the version cites no longer gives its sums: the package would not verify (C-22).
        if (error instanceof RangeError && error.message === "package_evidence") return privateJson({ error: "evidence_mismatch" }, 409);
        throw error;
      }
    } else {
      const dossier = buildDossier(view, format === "xlsx" ? [] : await readDossierCollections(owner, view), decision, tasks);
      if (format === "json") built = file(new TextEncoder().encode(JSON.stringify(dossier)), "application/json");
      else if (format === "csv") built = file(new TextEncoder().encode(dossierCsv(dossier, lang)), "text/csv; charset=utf-8");
      else if (format === "xlsx") {
        built = file(new Uint8Array(await graphXlsx(dossier.graph, { id, version, createdAt: view.versionCreatedAt,
          chains: dossier.addresses.map(entry => entry.chain), transferDecisions: dossier.transferDecisions,
          decision: decisionRows(decision, lang) }, lang,
          dossier.nodeViews, dossier.paths, dossier.evidence, dossier.conclusion, dossier.annotations, dossier.connectionColors,
          [nodeMarkSheet(dossier, dossier.graph, lang), taskSignalSheet(taskSignalLines(dossier.tasks ?? [], dossier.signals ?? [], lang), lang),
            runSheet(dossier.runs ?? [], lang)].filter(sheet => sheet !== undefined))), GRAPH_XLSX_TYPE);
      } else built = file(new Uint8Array(await renderToBuffer(CaseDossierDocument({ dossier, lang }))), "application/pdf");
    }
    // The journal row comes after a successful build and holds the sums of what is given out (security review of C1, F5).
    // A version whose text no longer gives its stored sum gets an evidence.mismatch row instead, and no file (C-23).
    const log = await logCaseExport(owner, id, version, format, lang, built.sums);
    if (log.state === "not_found") return privateJson({ error: "not_found" }, 404);
    if (log.state === "mismatch") return privateJson({ error: "evidence_mismatch" }, 409);
    return new Response(built.bytes, { headers: { "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="${format === GRAPH_REPORT_FORMAT ? graphReportFilename(id, version) : dossierFilename(id, version, format)}"`, "Content-Type": built.type, ...built.headers } });
  });
}

export { exportDossier as GET, exportDossier as POST };
