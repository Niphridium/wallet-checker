import { createHash } from "node:crypto";
import { caseBody, caseRequest, caseResponse, commitCase, createCaseInput, createGraphDocument, listCases, normalizeCaseAddresses, readCase } from "@/lib/cases/server";
import type { CaseDocument } from "@/lib/cases/model";
import { copyCaseGraph } from "@/lib/cases/graph-import";

export async function GET(request: Request) {
  return caseRequest(request, async owner => caseResponse({ cases: await listCases(owner, new URL(request.url).searchParams.get("archived") === "1") }));
}

export async function POST(request: Request) {
  return caseRequest(request, async owner => {
    const input = createCaseInput.safeParse(await caseBody(request));
    if (!input.success) return caseResponse({ error: "invalid_case" }, 400);
    const { id, title, notes, graph } = input.data;
    const creationDigest = graph ? createHash("sha256").update(JSON.stringify(input.data)).digest("hex") : undefined;
    if (creationDigest) {
      const existing = await readCase(owner, id, 1, false);
      if (existing) return existing.document.creationDigest === creationDigest
        ? caseResponse({ id, version: existing.version }, 201) : caseResponse({ error: "already_created", id }, 409);
    }
    const addresses = await normalizeCaseAddresses(input.data.addresses);
    if (!addresses || addresses.size !== input.data.addresses.length || (!graph && (addresses.size > 2 || new Set([...addresses.values()].map(address => address.chain)).size > 1))) {
      return caseResponse({ error: "invalid_address" }, 400);
    }
    let initial: CaseDocument = { title, notes, addresses: [...addresses.values()], snapshots: [], positions: {}, ...(creationDigest && { creationDigest }) };
    let copySource: CaseDocument | undefined;
    if (graph?.importFrom) {
      const { caseId, version } = graph.importFrom;
      const original = await readCase(owner, caseId, version, false);
      if (!original) return caseResponse({ error: "snapshot_missing" }, 404);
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
    if (!draft.document) return caseResponse({ error: draft.error }, draft.status);
    const version = await commitCase(owner, id, 0, draft.document);
    if (!version) return caseResponse({ error: "not_found" }, 404);
    if (creationDigest) {
      const saved = await readCase(owner, id, 1, false);
      if (!saved) return caseResponse({ error: "unavailable" }, 503);
      if (saved.document.creationDigest !== creationDigest) return caseResponse({ error: "already_created", id }, 409);
    }
    return caseResponse({ id, version: creationDigest ? 1 : version }, 201);
  });
}
