import { createHash } from "node:crypto";
import { ownerRoute, privateJson, readJsonBody } from "@/lib/api/owner-route";
import { commitCase, createCaseInput, createGraphDocument, listCases, normalizeCaseAddresses, readCase } from "@/lib/cases/server";
import type { CaseDocument } from "@/lib/cases/model";
import { copyCaseGraph } from "@/lib/cases/graph-import";

export async function GET(request: Request) {
  return ownerRoute(request, "/api/cases", async owner => privateJson({ cases: await listCases(owner, new URL(request.url).searchParams.get("archived") === "1") }));
}

export async function POST(request: Request) {
  return ownerRoute(request, "/api/cases", async owner => {
    const input = createCaseInput.safeParse(await readJsonBody(request));
    if (!input.success) return privateJson({ error: "invalid_case" }, 400);
    const { id, title, notes, graph } = input.data;
    const creationDigest = graph ? createHash("sha256").update(JSON.stringify(input.data)).digest("hex") : undefined;
    if (creationDigest) {
      const existing = await readCase(owner, id, 1, false);
      if (existing) return existing.document.creationDigest === creationDigest
        ? privateJson({ id, version: existing.version }, 201) : privateJson({ error: "already_created", id }, 409);
    }
    const addresses = await normalizeCaseAddresses(input.data.addresses);
    if (!addresses || addresses.size !== input.data.addresses.length || (!graph && (addresses.size > 2 || new Set([...addresses.values()].map(address => address.chain)).size > 1))) {
      return privateJson({ error: "invalid_address" }, 400);
    }
    let initial: CaseDocument = { title, notes, addresses: [...addresses.values()], snapshots: [], positions: {}, ...(creationDigest && { creationDigest }) };
    let copySource: CaseDocument | undefined;
    if (graph?.importFrom) {
      const { caseId, version } = graph.importFrom;
      const original = await readCase(owner, caseId, version, false);
      if (!original) return privateJson({ error: "snapshot_missing" }, 404);
      copySource = original.document;
      const restored = copyCaseGraph(original.document, graph.importFrom);
      const rootAddresses = new Set(original.document.addresses.map(entry => entry.address));
      initial = {
        ...restored, ...initial, snapshots: restored.snapshots,
        deepChecks: restored.deepChecks?.filter(report => addresses.has(report.address)),
        paths: restored.paths?.filter(path => {
          const from = path.hops[0]?.from;
          const to = path.hops.at(-1)?.to;
          return from && to && (!rootAddresses.has(from) || addresses.has(from)) && (!rootAddresses.has(to) || addresses.has(to));
        }),
      };
    }
    const restoredIds = new Set(initial.snapshots.map(snapshot => snapshot.id));
    const draft = graph ? await createGraphDocument(owner, initial, {
      ...graph, snapshotIds: graph.snapshotIds.filter(snapshot => !restoredIds.has(snapshot)),
    }, copySource) : { document: initial };
    if (!draft.document) return privateJson({ error: draft.error }, draft.status);
    const version = await commitCase(owner, id, 0, draft.document);
    if (!version) return privateJson({ error: "not_found" }, 404);
    if (creationDigest) {
      const saved = await readCase(owner, id, 1, false);
      if (!saved) return privateJson({ error: "unavailable" }, 503);
      if (saved.document.creationDigest !== creationDigest) return privateJson({ error: "already_created", id }, 409);
    }
    return privateJson({ id, version: creationDigest ? 1 : version }, 201);
  });
}
