import { renderToBuffer } from "@react-pdf/renderer";
import { frozenCasePackage } from "@/lib/cases/dossier-package";
import { z } from "zod";
import { readDossierCollections } from "@/lib/cases/dossier-collections";
import { buildDossier, dossierCsv, dossierFilename, DOSSIER_FORMATS } from "@/lib/cases/dossier";
import { ownerRoute, privateJson } from "@/lib/api/owner-route";
import { readCase } from "@/lib/cases/server";
import { CaseDossierDocument } from "@/lib/pdf/CaseDossierDocument";
import { graphXlsx, GRAPH_XLSX_TYPE } from "@/lib/risk/graph-xlsx";
import { nodeMarkSheet } from "@/programs/graph/desk/desk-sheet";

const query = z.object({
  version: z.string().regex(/^[1-9][0-9]{0,9}$/).transform(Number).pipe(z.number().max(2_147_483_647)),
  format: z.enum(DOSSIER_FORMATS),
  lang: z.enum(["ru", "en"]).catch("en"),
});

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
    const headers = {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="${dossierFilename(id, version, format)}"`,
    };
    if (format === "zip") {
      try {
        const pkg = await frozenCasePackage(owner, view, lang, dossier => renderToBuffer(CaseDossierDocument({ dossier, lang })));
        return new Response(new Uint8Array(pkg.bytes), { headers: { ...headers, "Content-Type": "application/zip",
          "X-Manifest-SHA256": pkg.manifestHash, "X-Archive-SHA256": pkg.archiveHash } });
      } catch (error) {
        if (error instanceof RangeError && error.message === "package_size") return privateJson({ error: "package_size" }, 413);
        throw error;
      }
    }
    const dossier = buildDossier(view, format === "xlsx" ? [] : await readDossierCollections(owner, view));
    if (format === "json") return Response.json(dossier, { headers });
    if (format === "csv") return new Response(dossierCsv(dossier, lang), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" } });
    if (format === "xlsx") {
      const bytes = await graphXlsx(dossier.graph, { id, version, createdAt: view.versionCreatedAt,
        chains: dossier.addresses.map(entry => entry.chain), transferDecisions: dossier.transferDecisions }, lang,
        dossier.nodeViews, dossier.paths, dossier.evidence, dossier.conclusion, dossier.annotations, dossier.connectionColors,
        [nodeMarkSheet(dossier, dossier.graph, lang)].filter(sheet => sheet !== undefined));
      return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": GRAPH_XLSX_TYPE } });
    }
    const bytes = await renderToBuffer(CaseDossierDocument({ dossier, lang }));
    return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": "application/pdf" } });
  });
}

export { exportDossier as GET, exportDossier as POST };
