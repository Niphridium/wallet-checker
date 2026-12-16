import { z } from "@/lib/zod";
import type { CaseNodeViews } from "@/lib/cases/model";
import type { GraphEdge, GraphNode } from "@/lib/risk/graph";
import { untrustedText } from "@/shared/untrusted-text";
import { nodeId } from "@/core/cases/desk-fields";

/*
 * The report inside the graph (wave G2, 05-app.md §д, ADR-046). The owner composes it next to the canvas; the composition is
 * the `graphReport` block of the case document and is saved with the version. The PDF is drawn on request from one saved
 * version and is not stored, so a version always gives the same content. The report computes nothing: it shows the public
 * check of each address as it was saved, never a score of its own. Personal list matches never reach it (C-33).
 * This file holds the composition and its limits, light enough for the browser draft; GraphReportDocument.tsx draws the PDF.
 * The dossier route of the core draws it, so it lives in the core; the assembly panel is in src/programs/graph/report.
 */
export const GRAPH_REPORT_FORMAT = "graph-pdf";
/** TA-6: past these the PDF says «показано N из M» and is still built. */
export const GRAPH_REPORT_LIMITS = { nodes: 150, transfers: 500, notes: 24, title: 100, conclusion: 2_000 } as const;

const reportTitle = z.string().max(GRAPH_REPORT_LIMITS.title).transform(title => untrustedText(title, GRAPH_REPORT_LIMITS.title));
export const caseGraphReport = z.object({
  title: reportTitle,
  conclusion: z.string().max(GRAPH_REPORT_LIMITS.conclusion),
  nodes: z.union([z.literal("visible"), z.array(nodeId).min(1).max(GRAPH_REPORT_LIMITS.nodes)
    .refine(ids => new Set(ids).size === ids.length)]),
  notes: z.boolean(),
  transfers: z.boolean(),
});
export type CaseGraphReport = z.infer<typeof caseGraphReport>;

/** The composition of a version that has none: the case title, every node not hidden, notes and transfers. */
export function defaultGraphReport(title: string): CaseGraphReport {
  return { title: untrustedText(title, GRAPH_REPORT_LIMITS.title), conclusion: "", nodes: "visible", notes: true, transfers: true };
}

export function sameGraphReport(a: CaseGraphReport | undefined, b: CaseGraphReport | undefined) {
  if (!a || !b) return a === b;
  return a.title === b.title && a.conclusion === b.conclusion && a.notes === b.notes && a.transfers === b.transfers
    && (a.nodes === b.nodes || (Array.isArray(a.nodes) && Array.isArray(b.nodes) && a.nodes.length === b.nodes.length
      && a.nodes.every((id, index) => id === b.nodes[index])));
}

/** A chosen list keeps only nodes of the version's graph; a list left empty becomes every visible node. */
export function reportOnGraph(report: CaseGraphReport | undefined, included: ReadonlySet<string>): CaseGraphReport | undefined {
  if (!report || report.nodes === "visible") return report;
  const nodes = report.nodes.filter(id => included.has(id));
  return { ...report, nodes: nodes.length ? nodes : "visible" };
}

/**
 * The nodes a composition takes from a graph and how many it asked for (TA-6). Past 150 the checked addresses stay, then the
 * nodes with the most connections; the graph order is kept.
 */
export function graphReportNodes(graph: { nodes: readonly Pick<GraphNode, "id" | "type">[]; edges: readonly Pick<GraphEdge, "source" | "target">[] },
  nodeViews: CaseNodeViews | undefined, report: Pick<CaseGraphReport, "nodes">) {
  const known = new Set(graph.nodes.map(node => node.id));
  const chosen = report.nodes === "visible" ? graph.nodes.map(node => node.id).filter(id => !nodeViews?.[id]?.hidden)
    : report.nodes.filter(id => known.has(id));
  if (chosen.length <= GRAPH_REPORT_LIMITS.nodes) return { ids: chosen, total: chosen.length };
  const degree = new Map<string, number>();
  for (const edge of graph.edges) for (const id of [edge.source, edge.target]) degree.set(id, (degree.get(id) ?? 0) + 1);
  const checked = new Set(graph.nodes.filter(node => node.type === "address").map(node => node.id));
  const kept = new Set(chosen.map((id, index) => ({ id, index, checked: checked.has(id), degree: degree.get(id) ?? 0 }))
    .sort((a, b) => Number(b.checked) - Number(a.checked) || b.degree - a.degree || a.index - b.index)
    .slice(0, GRAPH_REPORT_LIMITS.nodes).map(item => item.id));
  return { ids: chosen.filter(id => kept.has(id)), total: chosen.length };
}

/** TA-1: the name of the file says what it is: a graph report of one case version. */
export const graphReportFilename = (caseId: string, version: number) => `nexus-graph-report-${caseId}-v${version}.pdf`;
