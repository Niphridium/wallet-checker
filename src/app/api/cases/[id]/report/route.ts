import { z } from "zod";
import { ownerRoute, privateJson, readJsonBody } from "@/lib/api/owner-route";
import { caseReportSource, commitCase, createGraphDocument, readCase } from "@/lib/cases/server";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return ownerRoute(request, "/api/cases/[id]/report", async owner => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return privateJson({ error: "not_found" }, 404);
    const source = caseReportSource.safeParse(await readJsonBody(request));
    if (!source.success) return privateJson({ error: "invalid_case" }, 400);
    const previous = await readCase(owner, id, undefined, false);
    if (!previous) return privateJson({ error: "not_found" }, 404);
    if (previous.document.snapshots.some(snapshot => snapshot.id === source.data.id)) return privateJson({ id, version: previous.version });
    const draft = await createGraphDocument(owner, previous.document, {
      positions: previous.document.positions, snapshotIds: [], reportSource: source.data,
    });
    if (!draft.document) return privateJson({ error: draft.error }, draft.status);
    const version = await commitCase(owner, id, previous.version, draft.document);
    if (version < 0) return privateJson({ error: "conflict" }, 409);
    return version ? privateJson({ id, version }) : privateJson({ error: "not_found" }, 404);
  });
}
