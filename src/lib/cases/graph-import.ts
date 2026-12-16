import { CHAINS } from "@/lib/chains/chain";
import { z } from "@/lib/zod";
import { validateAddress } from "@/lib/chains/address";
import { caseJsonKey } from "./json-key";
import { buildCaseGraph, CASE_LIMITS, type CaseDocument } from "./model";
import { connectionColorsSchema } from "./connection-colors";
import { caseAnnotations } from "./annotations";
import { savedRiskProfile } from "./risk-preview";
import { caseGraphView } from "./graph-view";
import { caseNodeColors, caseNodeGroups, marksOnGraph } from "@/core/cases/desk-fields";

export const GRAPH_IMPORT_BYTES = 8 * 1024 * 1024;
export const graphImportSource = z.object({ caseId: z.uuid(), version: z.number().int().min(1).max(2_147_483_647) });
export type GraphImportSource = z.infer<typeof graphImportSource>;

export function graphCopySource(caseId: unknown, version: unknown): GraphImportSource | undefined {
  if (typeof version !== "string" || !/^[1-9]\d{0,9}$/.test(version)) return undefined;
  return graphImportSource.safeParse({ caseId, version: Number(version) }).data;
}

export function graphCopyPath(source: GraphImportSource) {
  return `/graphs/new?copy=${source.caseId}&version=${source.version}`;
}

const address = z.object({ chain: z.enum(CHAINS), address: z.string().min(1).max(100) });
const coordinates = z.number().finite().min(-20_000).max(20_000);
const position = z.object({ x: coordinates, y: coordinates });
const views = z.record(z.string().max(256), z.object({
  label: z.string().max(CASE_LIMITS.nodeLabel).optional(), note: z.string().max(CASE_LIMITS.nodeNote).optional(),
  pinned: z.boolean().optional(), hidden: z.boolean().optional(),
})).refine(value => Object.keys(value).length <= CASE_LIMITS.nodeViews);
const fields = z.object({
  title: z.string().max(CASE_LIMITS.title),
  notes: z.string().max(CASE_LIMITS.notes),
  addresses: z.array(address).min(1).max(CASE_LIMITS.addresses),
  nodeViews: views.optional(),
  connectionColors: connectionColorsSchema.optional(),
  groups: caseNodeGroups.optional(),
  nodeColors: caseNodeColors.optional(),
  annotations: caseAnnotations.optional(),
  riskProfile: savedRiskProfile.optional(),
  graphView: caseGraphView.nullable().optional(),
});
const dossier = fields.extend({
  schemaVersion: z.literal(1),
  ...graphImportSource.shape,
  graph: z.object({ nodes: z.array(position.extend({ id: z.string().max(256) })) }),
});
const draft = z.object({
  schema: z.literal(1),
  editable: fields.extend({ addresses: z.array(address).max(CASE_LIMITS.addresses),
    positions: z.record(z.string().max(256), position).refine(value => Object.keys(value).length <= CASE_LIMITS.positions),
  }).refine(value => Boolean(value.addresses.length || value.annotations?.length)),
});

export class GraphImportAddressError extends Error {
  constructor(readonly row: number, readonly reason: "address" | "chain" | "duplicate", readonly firstRow?: number) {
    super("invalid_address");
  }
}

export async function parseGraphImport(raw: string): Promise<{ document: CaseDocument; source?: GraphImportSource }> {
  if (raw.length > GRAPH_IMPORT_BYTES) throw new Error("import_size");
  let data: unknown;
  try { data = JSON.parse(raw.replace(/^\uFEFF/, "")); }
  catch { throw new Error("import_format"); }
  const exported = dossier.safeParse(data);
  const local = exported.success ? undefined : draft.safeParse(data);
  const layout = exported.data ?? local?.data?.editable;
  if (!layout) {
    const isDossier = typeof data === "object" && data !== null && "schemaVersion" in data;
    const issues = isDossier ? exported.error?.issues : local?.error?.issues;
    for (const issue of issues ?? []) {
      const path = issue.path.slice(isDossier ? 0 : 1);
      if (path[0] === "addresses" && typeof path[1] === "number") {
        throw new GraphImportAddressError(path[1] + 1, path[2] === "chain" ? "chain" : "address");
      }
    }
    throw new Error("import_format");
  }
  const addresses = layout.addresses;
  const seen = new Map<string, number>();
  for (const [index, input] of addresses.entries()) {
    const parsed = await validateAddress(input.address);
    if (!parsed.ok || parsed.address !== input.address) throw new GraphImportAddressError(index + 1, "address");
    if (parsed.chain !== input.chain) throw new GraphImportAddressError(index + 1, "chain");
    const previous = seen.get(input.address);
    if (previous !== undefined) throw new GraphImportAddressError(index + 1, "duplicate", previous);
    seen.set(input.address, index + 1);
  }
  const allowed = new Set(addresses.map(({ address }) => `a:${address}`));
  const positions = exported.success ? exported.data.graph.nodes.map(({ id, x, y }) => [id, { x, y }] as const)
    : Object.entries(local?.data?.editable.positions ?? {});
  const nodeViews = Object.fromEntries(Object.entries(layout.nodeViews ?? {}).filter(([id]) => allowed.has(id)));
  // Like node labels, groups and colours of a file keep only the file's own addresses until their checks load.
  const { groups, nodeColors } = marksOnGraph(layout.groups, layout.nodeColors, allowed);
  return {
    document: { title: layout.title, notes: layout.notes, addresses, snapshots: [],
      positions: Object.fromEntries(positions.filter(([id]) => allowed.has(id))), nodeViews, connectionColors: layout.connectionColors,
      ...(groups && { groups }), ...(nodeColors && { nodeColors }), annotations: layout.annotations,
      riskProfile: layout.riskProfile,
      graphView: layout.graphView ? { ...layout.graphView, pathId: undefined } : layout.graphView },
    ...(exported.success && { source: { caseId: exported.data.caseId, version: exported.data.version } }),
  };
}

/** Copy graph data from a version already authorized for the current account. */
export function copyCaseGraph(document: CaseDocument, source: GraphImportSource): CaseDocument {
  const { title, notes, addresses, snapshots, positions, nodeViews, connectionColors, groups, nodeColors, annotations, graphView, riskProfile, deepChecks, paths } = document;
  return { title, notes, addresses, snapshots, positions, nodeViews, connectionColors, groups, nodeColors, annotations, graphView, riskProfile, deepChecks, paths,
    ...(document.transferDecisions?.length && { transferDecisions: document.transferDecisions.map(row =>
      ({ ...row, sourceCaseId: row.sourceCaseId ?? source.caseId })) }),
    ...(document.eventReceiptSources && { eventReceiptSources: document.eventReceiptSources }),
    ...(document.receiptReviews?.length && { receiptReviews: document.receiptReviews.map(row =>
      ({ ...row, sourceCaseId: row.sourceCaseId ?? source.caseId })) }),
    ...(document.tronReceipts?.length && { tronReceipts: document.tronReceipts }),
    ...(document.travelRuleDemo && { travelRuleDemo: document.travelRuleDemo }), importedFrom: source };
}

/** A saved decision applies only to the exact observations the analyst reviewed. */
export function retainCopiedEvidence(draft: CaseDocument, original: CaseDocument, graph: ReturnType<typeof buildCaseGraph>) {
  if (draft.transferDecisions?.length) {
    const indexed = (conflicts: typeof graph.tronTransferConflicts) => new Map((conflicts ?? []).map(issue =>
      [issue.txId.toLowerCase() + ":" + issue.eventIndex, JSON.stringify(issue.observations.map(caseJsonKey).sort())]));
    const before = indexed(buildCaseGraph(original).tronTransferConflicts);
    const after = indexed(graph.tronTransferConflicts);
    draft.transferDecisions = draft.transferDecisions.filter(row => {
      const key = row.txId.toLowerCase() + ":" + row.eventIndex;
      return before.has(key) && before.get(key) === after.get(key);
    });
    if (!draft.transferDecisions.length) delete draft.transferDecisions;
  }
  if (draft.eventReceiptSources) {
    const verified = new Set(draft.transferDecisions?.filter(row => row.match?.receiptHash).map(row => row.txId.toLowerCase()));
    draft.eventReceiptSources = Object.fromEntries(Object.entries(draft.eventReceiptSources).filter(([txId]) => verified.has(txId.toLowerCase())));
    if (!Object.keys(draft.eventReceiptSources).length) delete draft.eventReceiptSources;
  }
  const runs = new Set(draft.deepChecks?.map(report => report.id));
  if (draft.receiptReviews) {
    draft.receiptReviews = draft.receiptReviews.filter(review => runs.has(review.runId));
    if (!draft.receiptReviews.length) delete draft.receiptReviews;
  }
  if (draft.tronReceipts) {
    draft.tronReceipts = draft.tronReceipts.filter(receipt => runs.has(receipt.runId));
    if (!draft.tronReceipts.length) delete draft.tronReceipts;
  }
}
