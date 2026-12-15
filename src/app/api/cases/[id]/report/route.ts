import { z } from "zod";
import { caseBody, caseReportSource, caseRequest, caseResponse, commitCase, createGraphDocument, readCase } from "@/lib/cases/server";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return caseRequest(request, async owner => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return caseResponse({ error: "not_found" }, 404);
    const source = caseReportSource.safeParse(await caseBody(request));
    if (!source.success) return caseResponse({ error: "invalid_case" }, 400);
    const previous = await readCase(owner, id, undefined, false);
    if (!previous) return caseResponse({ error: "not_found" }, 404);
    if (previous.document.snapshots.some(snapshot => snapshot.id === source.data.id)) return caseResponse({ id, version: previous.version });
    const draft = await createGraphDocument(owner, previous.document, {
      positions: previous.document.positions, snapshotIds: [], reportSource: source.data,
    });
    if (!draft.document) return caseResponse({ error: draft.error }, draft.status);
    const version = await commitCase(owner, id, previous.version, draft.document);
    if (version < 0) return caseResponse({ error: "conflict" }, 409);
    return version ? caseResponse({ id, version }) : caseResponse({ error: "not_found" }, 404);
  });
}
