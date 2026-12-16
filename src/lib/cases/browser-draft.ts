import { CHAINS } from "@/lib/chains/chain";
import { graphRouteInput, type GraphDraftDocument } from "./graph-route-input";
import { caseJsonKey } from "./json-key";
import { z } from "@/lib/zod";
import { CASE_LIMITS, type CaseDocument, type CaseSnapshot } from "./model";
import { connectionColorsSchema } from "./connection-colors";
import { caseAnnotations } from "./annotations";
import { savedRiskProfile } from "./risk-preview";
import { caseGraphView } from "./graph-view";
import { caseNodeColors, caseNodeGroups } from "@/core/cases/desk-fields";
import { caseGraphReport } from "@/core/cases/graph-report";

export const GRAPH_ADDRESS_INPUT_LIMIT = CASE_LIMITS.addresses * 104;

type Editable = Pick<GraphDraftDocument, "pendingRoutes" | "title" | "notes" | "addresses" | "positions" | "nodeViews" | "connectionColors" | "groups" | "nodeColors" | "annotations" | "riskProfile" | "graphView" | "graphReport" | "importedFrom">;
export type DraftFields = { addressText: string; nextAddress: string; snapshotInput: string; naming: boolean };
export type BrowserCaseDraft = {
  schema: 1;
  baseVersion: number;
  savedAt: string;
  fields: DraftFields;
  editable: Editable;
  snapshots: CaseSnapshot[];
  creationId?: string;
  attemptId?: string;
  submitted?: SubmittedCaseEdit;
};

const point = z.object({ x: z.number().finite(), y: z.number().finite() });
const checkpointSchema = z.object({
  schema: z.literal(1), baseVersion: z.number().int().nonnegative(), savedAt: z.iso.datetime(),
  fields: z.object({
    addressText: z.string().max(100_000), nextAddress: z.string().max(GRAPH_ADDRESS_INPUT_LIMIT),
    snapshotInput: z.string().max(350), naming: z.boolean(),
  }),
  editable: z.object({
    title: z.string().max(CASE_LIMITS.title),
    notes: z.string().max(CASE_LIMITS.notes),
    addresses: z.array(z.object({ address: z.string().min(1).max(100), chain: z.enum(CHAINS) })).max(CASE_LIMITS.addresses),
    positions: z.record(z.string(), point),
    connectionColors: connectionColorsSchema.optional(),
    groups: caseNodeGroups.optional(),
    nodeColors: caseNodeColors.optional(),
    annotations: caseAnnotations.optional(),
    riskProfile: savedRiskProfile.optional(),
    graphView: caseGraphView.nullable().optional(),
    graphReport: caseGraphReport.optional(),
    nodeViews: z.record(z.string(), z.object({
      label: z.string().max(CASE_LIMITS.nodeLabel).optional(), note: z.string().max(CASE_LIMITS.nodeNote).optional(),
      pinned: z.boolean().optional(), hidden: z.boolean().optional(),
    })).optional(),
    pendingRoutes: z.array(graphRouteInput).max(CASE_LIMITS.paths).optional(),
    importedFrom: z.object({ caseId: z.uuid(), version: z.number().int().min(1).max(2_147_483_647) }).optional(),
  }),
  snapshots: z.array(z.custom<CaseSnapshot>(value => {
    if (!value || typeof value !== "object") return false;
    const item = value as Partial<CaseSnapshot>;
    return typeof item.id === "string" && typeof item.address === "string" && typeof item.checkedAt === "string"
      && (item.chain === "tron" || item.chain === "bitcoin")
      && Array.isArray(item.graph?.nodes) && Array.isArray(item.graph?.edges);
  })).max(CASE_LIMITS.snapshots),
  creationId: z.uuid().optional(),
  attemptId: z.uuid().optional(),
});
const submittedSchema = checkpointSchema.pick({ baseVersion: true, editable: true, fields: true }).extend({
  attemptId: z.uuid(), snapshotIds: z.array(z.string()).max(CASE_LIMITS.snapshots),
});
export type SubmittedCaseEdit = { baseVersion: number; editable: Editable; fields: DraftFields; attemptId: string; snapshotIds: string[] };
const draftSchema = checkpointSchema.extend({ submitted: submittedSchema.optional() });

type StorageSlot = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Slots = { tab?: StorageSlot; browser?: StorageSlot };
type Stored = { raw: string; draft: BrowserCaseDraft };
export type DraftStorageStatus = "browser" | "tab" | "unavailable";

function readStored(slot: StorageSlot | undefined, key: string): Stored | null | undefined {
  if (!slot) return undefined;
  try {
    const raw = slot.getItem(key);
    if (!raw) return null;
    const parsed = draftSchema.safeParse(JSON.parse(raw));
    return parsed.success ? { raw, draft: parsed.data } : undefined;
  } catch { return undefined; }
}

function writeStored(slot: StorageSlot | undefined, key: string, raw: string) {
  try {
    if (!slot) return false;
    slot.setItem(key, raw);
    return true;
  } catch { return false; }
}

export function openBrowserCaseDraft(key: string, slots: Slots) {
  const tab = readStored(slots.tab, key);
  const browser = readStored(slots.browser, key);
  // An independent edit from this tab takes precedence over a later draft in another tab.
  const stored = tab ?? browser;
  let browserRaw = tab && browser && tab.raw !== browser.raw ? undefined : browser?.raw ?? (browser === null ? null : undefined);
  let tabRaw = tab?.raw ?? null;
  return {
    data: stored?.draft,
    status: (stored && stored.raw === browser?.raw ? "browser" : stored ? "tab" : undefined) as DraftStorageStatus | undefined,
    write(value: BrowserCaseDraft): DraftStorageStatus {
      const raw = JSON.stringify(value);
      const inTab = writeStored(slots.tab, key, raw);
      if (inTab) tabRaw = raw;
      try {
        if (browserRaw !== undefined && slots.browser?.getItem(key) === browserRaw && writeStored(slots.browser, key, raw)) {
          browserRaw = raw;
          return "browser";
        }
      } catch { /* The tab copy can still be restored after a reload. */ }
      return inTab ? "tab" : "unavailable";
    },
    clear() {
      try { if (tabRaw !== null && slots.tab?.getItem(key) === tabRaw) slots.tab.removeItem(key); }
      catch { /* Private storage can be disabled. */ }
      try {
        if (browserRaw && slots.browser?.getItem(key) === browserRaw) {
          slots.browser.removeItem(key);
          browserRaw = null;
        }
      } catch { /* A separate tab's draft is never removed. */ }
      tabRaw = null;
    },
  };
}

export function caseDraftStorageKey(ownerId: string, scope: string) {
  return `wallet-checker:case-draft:v1:${encodeURIComponent(ownerId)}:${encodeURIComponent(scope)}`;
}

/** Keys of this owner's unsaved case drafts (titles, notes, addresses) in one browser storage. */
export function ownerCaseDraftKeys(ownerId: string, storage: Pick<Storage, "length" | "key">) {
  const prefix = caseDraftStorageKey(ownerId, "");
  return Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((key): key is string => !!key?.startsWith(prefix));
}

export function captureCaseDraft(document: GraphDraftDocument, baseline: CaseDocument | undefined, baseVersion: number,
  fields: DraftFields, creationId?: string): BrowserCaseDraft {
  const active = new Set(document.addresses.map(item => item.address));
  const saved = new Set(baseline?.snapshots.map(snapshot => snapshot.id));
  const { title, notes, addresses, positions, nodeViews, connectionColors, groups, nodeColors, annotations, graphView, graphReport, riskProfile, pendingRoutes,
    importedFrom } = document;
  return {
    schema: 1, baseVersion, savedAt: new Date().toISOString(), fields,
    editable: { title, notes, addresses, positions, nodeViews, connectionColors, groups, nodeColors, annotations, graphView, graphReport, riskProfile, pendingRoutes,
      importedFrom },
    snapshots: document.snapshots.filter(snapshot => active.has(snapshot.address) && !saved.has(snapshot.id)), creationId,
  };
}

/** A receipt applies only to the exact checkpoint that was sent. */
export function sameCaseCheckpoint(previous: BrowserCaseDraft, next: BrowserCaseDraft) {
  const editable = (draft: BrowserCaseDraft) => ({ ...draft, savedAt: undefined, attemptId: undefined });
  const before = editable(previous);
  const after = editable(next);
  if (before.baseVersion !== after.baseVersion || before.editable.notes !== after.editable.notes
    || before.editable.title !== after.editable.title || before.fields.addressText !== after.fields.addressText
    || before.fields.nextAddress !== after.fields.nextAddress) return false;
  return caseJsonKey(before) === caseJsonKey(after);
}

export function restoreCaseDraft(baseline: CaseDocument, draft: BrowserCaseDraft): GraphDraftDocument {
  const snapshots = new Map(baseline.snapshots.map(snapshot => [snapshot.address, snapshot]));
  for (const snapshot of draft.snapshots) snapshots.set(snapshot.address, snapshot);
  return { ...baseline, ...draft.editable, snapshots: [...snapshots.values()] };
}

export function submittedCaseEdit(draft: BrowserCaseDraft, attemptId: string): SubmittedCaseEdit {
  const { baseVersion, editable, fields } = draft;
  const addresses = new Set(fields.addressText.split(/[\s,;]+/).filter(Boolean));
  return { baseVersion, editable, fields, attemptId, snapshotIds: draft.snapshots.filter(s => addresses.has(s.address)).map(s => s.id) };
}

export function caseEditRequest(edit: SubmittedCaseEdit) {
  const d = edit.editable;
  const input = edit.fields.snapshotInput.trim();
  const snapshotId = input.match(/\/report\/([a-f0-9-]{36})(?:[/?#]|$)/)?.[1] ?? input;
  return {
    attemptId: edit.attemptId, baseVersion: edit.baseVersion, title: d.title, notes: d.notes,
    addresses: edit.fields.addressText.split(/[\s,;]+/).filter(Boolean), positions: d.positions,
    connectionColors: d.connectionColors, groups: d.groups, nodeColors: d.nodeColors, nodeViews: d.nodeViews, annotations: d.annotations,
    graphView: d.graphView, graphReport: d.graphReport, riskProfile: d.riskProfile, snapshotId: snapshotId || undefined,
    routes: d.pendingRoutes?.length ? d.pendingRoutes : undefined, snapshotIds: edit.snapshotIds,
  };
}

/** Apply only edits made after submission to the document actually accepted by the server. */
export function followingCaseDraft(draft: BrowserCaseDraft, sent: SubmittedCaseEdit, accepted: CaseDocument, version: number) {
  const differs = (a: unknown, b: unknown) => caseJsonKey(a) !== caseJsonKey(b);
  const editableKeys = new Set([...Object.keys(sent.editable), ...Object.keys(draft.editable)] as (keyof Editable)[]);
  const changes = Object.fromEntries([...editableKeys]
    .filter(key => key !== "pendingRoutes" && differs(draft.editable[key], sent.editable[key]))
    .map(key => [key, draft.editable[key]]));
  const submittedRoutes = new Set(sent.editable.pendingRoutes?.map(route => caseJsonKey(route)));
  const pendingRoutes = draft.editable.pendingRoutes?.filter(route => !submittedRoutes.has(caseJsonKey(route)));
  const snapshots = draft.snapshots.filter(snapshot => !sent.snapshotIds.includes(snapshot.id));
  const fields = { ...draft.fields,
    addressText: draft.fields.addressText === sent.fields.addressText ? accepted.addresses.map(a => a.address).join("\n") : draft.fields.addressText,
    snapshotInput: draft.fields.snapshotInput === sent.fields.snapshotInput ? "" : draft.fields.snapshotInput,
  };
  if (!Object.keys(changes).length && !pendingRoutes?.length && !snapshots.length && !fields.snapshotInput
      && fields.addressText === accepted.addresses.map(a => a.address).join("\n") && !fields.nextAddress.trim()) return;
  const document: GraphDraftDocument = { ...accepted, ...changes, pendingRoutes };
  const byAddress = new Map(accepted.snapshots.map(s => [s.address, s]));
  for (const snapshot of snapshots) byAddress.set(snapshot.address, snapshot);
  document.snapshots = [...byAddress.values()];
  return captureCaseDraft(document, accepted, version, fields);
}
