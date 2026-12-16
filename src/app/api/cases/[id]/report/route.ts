import { z } from "zod";
import { ownerRoute, privateJson, readJsonBody } from "@/lib/api/owner-route";
import { caseReportSource, caseTooLarge, commitCase, createGraphDocument, readCase } from "@/lib/cases/server";
import { caseRuns, RUN_EVIDENCE_LIMIT } from "@/core/evidence/run";
import { runEvidence } from "@/core/evidence/run-server";

// A saved report or check, or a scheme run of the owner («Добавить в кейс» on the run page, D1a).
const attached = z.discriminatedUnion("kind", [...caseReportSource.options, z.object({ kind: z.literal("run"), id: z.uuid() })]);

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return ownerRoute(request, "/api/cases/[id]/report", async owner => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return privateJson({ error: "not_found" }, 404);
    const source = attached.safeParse(await readJsonBody(request));
    if (!source.success) return privateJson({ error: "invalid_case" }, 400);
    const previous = await readCase(owner, id, undefined, false);
    if (!previous) return privateJson({ error: "not_found" }, 404);
    let document;
    if (source.data.kind === "run") {
      const runs = caseRuns(previous.document);
      if (runs.some(run => run.id === source.data.id)) return privateJson({ id, version: previous.version });
      if (runs.length >= RUN_EVIDENCE_LIMIT) return privateJson({ error: "case_limit" }, 400);
      // The run's sums are checked on its texts first: a changed run never becomes evidence (C-22).
      const evidence = await runEvidence(owner, source.data.id);
      if (evidence === "not_found") return privateJson({ error: "not_found" }, 404);
      if (evidence === "mismatch") return privateJson({ error: "evidence_mismatch" }, 409);
      document = { ...previous.document, evidence: [...previous.document.evidence ?? [], evidence] };
      if (caseTooLarge(document)) return privateJson({ error: "case_size" }, 409);
    } else {
      if (previous.document.snapshots.some(snapshot => snapshot.id === source.data.id)) return privateJson({ id, version: previous.version });
      const draft = await createGraphDocument(owner, previous.document, {
        positions: previous.document.positions, snapshotIds: [], reportSource: source.data,
      });
      if (!draft.document) return privateJson({ error: draft.error }, draft.status);
      document = draft.document;
    }
    const version = await commitCase(owner, id, previous.version, document);
    if (version < 0) return privateJson({ error: "conflict" }, 409);
    return version ? privateJson({ id, version }) : privateJson({ error: "not_found" }, 404);
  });
}
