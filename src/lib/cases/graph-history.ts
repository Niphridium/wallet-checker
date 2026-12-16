import type { GraphDraftDocument } from "./graph-route-input";
import type { CaseDocument } from "./model";
import { sameGraphReport, type CaseGraphReport } from "@/core/cases/graph-report";

type GraphFields = Pick<GraphDraftDocument, "pendingRoutes" | "addresses" | "snapshots" | "positions" | "nodeViews" | "connectionColors" | "groups" | "nodeColors" | "annotations" | "graphView" | "riskProfile">;
type GraphRevision = GraphFields & { addressText: string };
type Draft = { document: GraphDraftDocument; addressText: string };

type GraphHistory = {
  draft?: Draft;
  past: GraphRevision[];
  future: GraphRevision[];
  group?: string;
  lastStep?: "undo" | "redo";
};

type HistoryAction =
  | { type: "reset"; document?: GraphDraftDocument; addressText?: string }
  | { type: "caseText"; field: "title" | "notes"; text: string }
  | { type: "report"; report: CaseGraphReport }
  | { type: "edit"; apply: (draft: Draft) => Draft; group?: string }
  | { type: "endGroup" }
  | { type: "undo" | "redo" };

const HISTORY_LIMIT = 40;
export const emptyGraphHistory: GraphHistory = { past: [], future: [] };

function graphRevision({ document, addressText }: Draft): GraphRevision {
  const { addresses, snapshots, positions, nodeViews, connectionColors, groups, nodeColors, annotations, graphView, pendingRoutes, riskProfile } = document;
  return { addresses, snapshots, positions, nodeViews, connectionColors, groups, nodeColors, annotations, graphView, pendingRoutes, riskProfile, addressText };
}

function sameRevision(a: GraphRevision, b: GraphRevision) {
  return a.pendingRoutes === b.pendingRoutes && a.addresses === b.addresses && a.snapshots === b.snapshots && a.positions === b.positions
    && a.connectionColors === b.connectionColors && a.groups === b.groups && a.nodeColors === b.nodeColors && a.nodeViews === b.nodeViews && a.riskProfile === b.riskProfile && a.annotations === b.annotations && a.graphView === b.graphView && a.addressText === b.addressText;
}

export function hasCaseDraftEdits(draft: Draft, baseline: CaseDocument) {
  return draft.document.title !== baseline.title || draft.document.notes !== baseline.notes
    || !sameGraphReport(draft.document.graphReport, baseline.graphReport)
    || !sameRevision(graphRevision(draft), graphRevision({ document: baseline,
      addressText: baseline.addresses.map(entry => entry.address).join("\n") }));
}

export function caseGraphHistory(state: GraphHistory, action: HistoryAction): GraphHistory {
  if (action.type === "reset") {
    const document = action.document;
    return document ? { ...emptyGraphHistory, draft: { document,
      addressText: action.addressText ?? document.addresses.map(entry => entry.address).join("\n") } } : emptyGraphHistory;
  }
  const { draft, past, future, group } = state;
  if (!draft) return state;
  if (action.type === "caseText") {
    if (draft.document[action.field] === action.text) return state;
    return { ...state, draft: { ...draft, document: { ...draft.document, [action.field]: action.text } }, group: undefined };
  }
  // The report composition is a form next to the canvas: like the case text, it is saved with the version and not undone.
  if (action.type === "report") {
    if (sameGraphReport(draft.document.graphReport, action.report)) return state;
    return { ...state, draft: { ...draft, document: { ...draft.document, graphReport: action.report } }, group: undefined };
  }
  if (action.type === "endGroup") return group ? { ...state, group: undefined } : state;

  const current = graphRevision(draft);
  if (action.type === "edit") {
    const next = action.apply(draft);
    if (sameRevision(current, graphRevision(next))) return state;
    return { draft: next, future: [], group: action.group,
      past: action.group && action.group === group ? past : [...past, current].slice(-HISTORY_LIMIT) };
  }

  const previous = action.type === "undo" ? past.at(-1) : future.at(-1);
  if (!previous) return state;
  const { addressText, ...graph } = previous;
  return {
    draft: { document: { ...draft.document, ...graph }, addressText },
    past: action.type === "undo" ? past.slice(0, -1) : [...past, current],
    future: action.type === "undo" ? [...future, current] : future.slice(0, -1),
    lastStep: action.type,
  };
}
