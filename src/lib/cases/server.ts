import "server-only";
import { graphRouteInput } from "./graph-route-input";
import { matchesGraphRoute, resolveGraphRoute } from "./graph-route";
import { z } from "zod";
import { validateAddress } from "@/lib/chains/address";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { readSavedRiskSnapshot } from "@/lib/reports/server";
import { buildCaseReportGraph, reportGraphAssessment } from "@/lib/risk/graph";
import { isCheckId, readCheckSnapshot } from "@/lib/storage/check-snapshots";
import { requestOwner, storageClient, storageConfigured } from "@/lib/storage/server";
import { normalizeTransactionHash } from "@/lib/transactions/model";
import { needsSnapshotBalances, type SnapshotBalanceSource, buildCaseGraph, placeCaseSnapshotTransfers, CASE_COORDINATE_LIMIT, CASE_LIMITS, type CaseAddress, type CaseDocument, type CaseListItem, type CaseView } from "./model";
import { colorsOnGraph, connectionColorsSchema } from "./connection-colors";
import { caseAnnotations } from "./annotations";
import { savedRiskProfile } from "./risk-preview";
import { caseGraphView } from "./graph-view";
import { layoutCaseGraph } from "./graph-layout";
import { graphImportSource, retainCopiedEvidence } from "./graph-import";
import type { GraphLibraryFocus } from "./graph-library";
import type { CaseReportSource } from "./report-source";

const columns = "id,title,current_version,updated_at,closed,archived";
const headers = { "Cache-Control": "private, no-store" };
const title = z.string().trim().min(1).max(CASE_LIMITS.title);
const coordinate = z.number().finite().min(-CASE_COORDINATE_LIMIT).max(CASE_COORDINATE_LIMIT);
const position = z.object({ x: coordinate, y: coordinate });
const caseAddresses = z.array(z.string().min(1).max(100));

const graphRoutes = z.array(graphRouteInput).max(CASE_LIMITS.paths).optional();
const graphSnapshotIds = z.array(z.string().refine(isCheckId)).max(CASE_LIMITS.snapshots);
const graphPositions = z.record(z.string().max(256), position).refine(value => Object.keys(value).length <= CASE_LIMITS.positions);
const graphNodeViews = z.record(z.string().max(256), z.object({
  label: z.string().trim().max(CASE_LIMITS.nodeLabel).optional(),
  note: z.string().trim().max(CASE_LIMITS.nodeNote).optional(),
  pinned: z.boolean().optional(),
  hidden: z.boolean().optional(),
})).refine(value => Object.keys(value).length <= CASE_LIMITS.nodeViews);
export const caseReportSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("check"), id: z.string().refine(isCheckId) }),
  z.object({ kind: z.literal("saved"), id: z.uuid() }),
]);

export function parseCaseReportSource(checkId: unknown, reportId: unknown) {
  if (checkId != null && reportId != null) return undefined;
  return caseReportSource.safeParse(reportId == null ? { kind: "check", id: checkId } : { kind: "saved", id: reportId }).data;
}

export async function parseGraphLibraryFocus(address: unknown, tx: unknown, node?: unknown): Promise<GraphLibraryFocus | undefined> {
  if ([address, tx, node].filter(value => value !== undefined).length !== 1) return;
  if (typeof address === "string" && address.length <= 100) {
    const wallet = await validateAddress(address);
    if (wallet.ok) return { kind: "address", value: wallet.address };
  } else if (typeof tx === "string" && tx.length <= 66) {
    const hash = normalizeTransactionHash(tx);
    if (hash) return { kind: "transaction", value: hash };
  } else if (typeof node === "string" && (/^[ae]:[A-Za-z0-9_.:-]{1,254}$/.test(node) || (node.startsWith("annotation:") && z.uuid().safeParse(node.slice(11)).success))) {
    return { kind: "node", value: node };
  }
}

export const createCaseInput = z.object({
  id: z.uuid(), title, addresses: caseAddresses.max(CASE_LIMITS.addresses).default([]), notes: z.string().max(CASE_LIMITS.notes).default(""),
  graph: z.object({
    positions: graphPositions,
    snapshotIds: graphSnapshotIds,
    routes: graphRoutes,
    attachId: z.string().refine(isCheckId).optional(),
    reportSource: caseReportSource.optional(),
    importFrom: graphImportSource.optional(),
    nodeViews: graphNodeViews.optional(),
    connectionColors: connectionColorsSchema.optional(),
    annotations: caseAnnotations.optional(),
    riskProfile: savedRiskProfile.optional(),
    graphView: caseGraphView.nullable().optional(),
  }).optional(),
});
export const updateCaseInput = z.object({
  attemptId: z.uuid().optional(),
  baseVersion: z.number().int().min(1).max(2_147_483_646),
  title,
  notes: z.string().max(CASE_LIMITS.notes),
  addresses: caseAddresses.max(CASE_LIMITS.addresses),
  positions: graphPositions,
  snapshotId: z.string().refine(isCheckId).optional(),
  snapshotIds: graphSnapshotIds.default([]),
  routes: graphRoutes,
  nodeViews: graphNodeViews.optional(),
  connectionColors: connectionColorsSchema.optional(),
  annotations: caseAnnotations.optional(),
  riskProfile: savedRiskProfile.optional(),
  graphView: caseGraphView.nullable().optional(),
});

export function caseResponse(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { ...headers, ...extra } });
}

export async function caseRequest(request: Request, action: (owner: string, user: NonNullable<Awaited<ReturnType<typeof requestOwner>>>) => Promise<Response>) {
  if (!storageConfigured()) return caseResponse({ error: "unavailable" }, 503);
  const limit = rateLimit(`cases:${clientIp(request.headers)}`, 60);
  if (!limit.ok) return caseResponse({ error: "rate_limit" }, 429, { "Retry-After": String(limit.retryAfter) });
  try {
    const owner = await requestOwner(request);
    return owner ? await action(owner.id, owner) : caseResponse({ error: "sign_in" }, 401);
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "WC423") return caseResponse({ error: "case_locked" }, 409);
    return caseResponse({ error: "unavailable" }, 503);
  }
}

export async function caseBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > 100_000) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function listCases(owner: string, archived = false): Promise<CaseListItem[]> {
  const { data, error } = await storageClient().from("wallet_cases")
    .select(columns).eq("owner_id", owner).eq("archived", archived).order("updated_at", { ascending: false });
  if (error) throw new Error("Case list unavailable");
  return data ?? [];
}

export async function readCase(owner: string, id: string, version?: number, includeHistory = true): Promise<CaseView | null> {
  const db = storageClient();
  const { data: item, error } = await db.from("wallet_cases")
    .select(columns).eq("owner_id", owner).eq("id", id).maybeSingle();
  if (error) throw new Error("Case unavailable");
  if (!item) return null;
  const selected = version ?? item.current_version;
  if (selected > item.current_version) return null;
  const { data: snapshot, error: snapshotError } = await db.from("wallet_case_versions")
    .select("version,document,created_at").eq("case_id", id).eq("version", selected).maybeSingle();
  if (snapshotError) throw new Error("Case version unavailable");
  if (!snapshot) return null;
  const { data: history, error: historyError } = includeHistory
    ? await db.from("wallet_case_versions").select("version,created_at,lifecycle_action").eq("case_id", id)
      .lte("version", item.current_version).order("version", { ascending: false }).limit(50)
    : { data: [], error: null };
  if (historyError) throw new Error("Case history unavailable");
  return { item, version: snapshot.version, versionCreatedAt: snapshot.created_at, document: snapshot.document, history: history ?? [] };
}

export async function commitCase(owner: string, id: string, baseVersion: number, document: CaseDocument): Promise<number> {
  const { data, error } = await storageClient().rpc("commit_wallet_case", {
    p_owner: owner, p_case: id, p_base: baseVersion, p_document: document,
  });
  if (error) throw error;
  if (typeof data !== "number") throw new Error("Case save failed");
  return data;
}

// Versions keep their original JSON. Recover a display value only from that exact report.
export async function readVersionBalances(owner: string, document: CaseDocument) {
  const missing = document.snapshots.filter(needsSnapshotBalances).slice(0, CASE_LIMITS.snapshots);
  const recovered: SnapshotBalanceSource[] = [];
  let partial = false;
  for (let start = 0; start < missing.length; start += 3) {
    const group = await Promise.allSettled(missing.slice(start, start + 3).map(async snapshot => {
      if (!z.uuid().safeParse(snapshot.id).success) return;
      let report = (isCheckId(snapshot.id) ? await readCheckSnapshot(snapshot.id) : null)?.report
        ?? (await readSavedRiskSnapshot(owner, snapshot.id))?.report;
      if (!report) {
        const { data, error } = await storageClient().from("wallet_reports").select("report")
          .eq("owner_id", owner).eq("chain", snapshot.chain).eq("address", snapshot.address)
          .eq("report->>id", snapshot.id).eq("generated_at", snapshot.checkedAt).limit(1).maybeSingle();
        if (error) throw error;
        report = data?.report;
      }
      if (!report || report.chain !== snapshot.chain || report.address !== snapshot.address ||
          Date.parse(report.generatedAt) !== Date.parse(snapshot.checkedAt)) return;
      const assessment = reportGraphAssessment(report);
      if (assessment?.balances?.length) return { snapshotId: snapshot.id, assessment };
    }));
    for (const item of group) {
      if (item.status === "rejected") partial = true;
      else if (item.value) recovered.push(item.value);
    }
  }
  return { balances: recovered, partial };
}

export async function normalizeCaseAddresses(input: string[]) {
  const addresses = new Map<string, CaseAddress>();
  for (const candidate of await Promise.all(input.map(validateAddress))) {
    if (!candidate.ok) return null;
    addresses.set(candidate.address, { address: candidate.address, chain: candidate.chain });
  }
  return addresses;
}

export async function readCaseReportSnapshot(owner: string, source: CaseReportSource) {
  const snapshot = source.kind === "check" ? await readCheckSnapshot(source.id) : await readSavedRiskSnapshot(owner, source.id);
  if (!snapshot) return null;
  const { report } = snapshot;
  return { id: source.id, chain: report.chain, address: report.address, checkedAt: report.generatedAt, graph: buildCaseReportGraph(report) };
}

export async function createGraphDocument(owner: string, document: CaseDocument, graph: NonNullable<z.infer<typeof createCaseInput>["graph"]>, copySource?: CaseDocument) {
  const addresses = new Map(document.addresses.map(entry => [entry.address, entry]));
  const ids = new Set(graph.snapshotIds);
  const attached = graph.reportSource ?? (graph.attachId ? { kind: "check", id: graph.attachId } as const : undefined);
  if (attached?.kind === "check") ids.delete(attached.id);
  const sources: CaseReportSource[] = [...ids].map(id => ({ kind: "check", id }));
  if (attached) sources.push(attached);
  const snapshots = new Map(document.snapshots.filter(item => addresses.has(item.address)).map(item => [item.address, item]));
  for (const source of sources) {
    const snapshot = await readCaseReportSnapshot(owner, source)
      ?? (source !== attached ? await readCaseReportSnapshot(owner, { kind: "saved", id: source.id }) : null);
    if (!snapshot) return { error: "snapshot_missing", status: 404 } as const;
    if (source === attached) addresses.set(snapshot.address, { address: snapshot.address, chain: snapshot.chain });
    if (!addresses.has(snapshot.address)) return { error: "invalid_address", status: 400 } as const;
    snapshots.delete(snapshot.address);
    snapshots.set(snapshot.address, snapshot);
  }
  if (addresses.size > CASE_LIMITS.addresses || snapshots.size > CASE_LIMITS.snapshots) return { error: "case_limit", status: 400 } as const;
  const placed = [...addresses.values()];
  const draft = { ...document, addresses: placed, snapshots: placeCaseSnapshotTransfers([...snapshots.values()], placed) };
  if (graph.annotations !== undefined) {
    if (graph.annotations.length) draft.annotations = graph.annotations;
    else delete draft.annotations;
  }
  if (graph.riskProfile) draft.riskProfile = graph.riskProfile;
  if (graph.graphView === null) delete draft.graphView;
  else if (graph.graphView) draft.graphView = graph.graphView;
  if (draft.graphView?.pathId && !draft.paths?.some(path => path.id === draft.graphView?.pathId)) {
    draft.graphView = { ...draft.graphView, pathId: undefined };
  }
  const built = buildCaseGraph(draft);
  if (copySource) retainCopiedEvidence(draft, copySource, built);
  const colors = colorsOnGraph(graph.connectionColors ?? draft.connectionColors, built.edges);
  if (colors) draft.connectionColors = colors;
  else delete draft.connectionColors;
  const included = new Set(built.nodes.map(node => node.id));
  draft.positions = Object.fromEntries(Object.entries(graph.positions).filter(([id]) => included.has(id)));
  const nodeViews = Object.entries(graph.nodeViews ?? draft.nodeViews ?? {}).flatMap(([id, view]) => {
    if (!included.has(id) || (!view.label && !view.note && !view.pinned && !view.hidden)) return [];
    return [[id, { ...(view.label && { label: view.label }), ...(view.note && { note: view.note }),
      ...(view.pinned && { pinned: true }), ...(view.hidden && { hidden: true }) }] as const];
  });
  if (nodeViews.length) draft.nodeViews = Object.fromEntries(nodeViews);
  else delete draft.nodeViews;
  const unplacedPins = new Set(nodeViews.filter(([id, view]) => view.pinned && !draft.positions[id]).map(([id]) => id));
  if (unplacedPins.size + Object.keys(draft.positions).length > CASE_LIMITS.positions) return { error: "case_limit", status: 400 } as const;
  if (unplacedPins.size) {
    for (const { id, x, y } of layoutCaseGraph(built, draft.positions).nodes) {
      if (unplacedPins.has(id)) draft.positions[id] = { x, y };
    }
  }
  if (graph.routes?.length) {
    const paths = [...draft.paths ?? []];
    for (const selection of graph.routes) {
      if (paths.some(path => matchesGraphRoute(path, selection))) continue;
      if (paths.length >= CASE_LIMITS.paths) return { error: "path_limit", status: 409 } as const;
      const path = resolveGraphRoute(draft, selection);
      if (!path) return { error: "path_missing", status: 404 } as const;
      paths.push({ ...path, id: crypto.randomUUID(), savedAt: new Date().toISOString() });
    }
    draft.paths = paths;
  }
  if (Buffer.byteLength(JSON.stringify(draft)) > 3 * 1024 * 1024) return { error: "case_size", status: 409 } as const;
  return { document: draft } as const;
}

export async function updateDocument(owner: string, previous: CaseDocument, input: z.infer<typeof updateCaseInput>) {
  const addresses = await normalizeCaseAddresses(input.addresses);
  if (!addresses) return { error: "invalid_address", status: 400 } as const;
  return createGraphDocument(owner, {
    ...previous, title: input.title, notes: input.notes, addresses: [...addresses.values()],
  }, { positions: input.positions, snapshotIds: input.snapshotIds, attachId: input.snapshotId, routes: input.routes,
    connectionColors: input.connectionColors, nodeViews: input.nodeViews, annotations: input.annotations, graphView: input.graphView, riskProfile: input.riskProfile });
}
