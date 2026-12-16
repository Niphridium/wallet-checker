import { z } from "@/lib/zod";
import { chainByFormat } from "@/lib/chains/address";
import { chainLabel } from "@/lib/chains/chain";
import { caseConnectionColor, caseDossierGraph } from "@/lib/cases/dossier";
import { caseEvidenceTransfers, formatEvidenceAmount } from "@/lib/cases/evidence";
import type { CaseDocument, CaseNodeViews, CaseView } from "@/lib/cases/model";
import { getDict, sourceDisplayName, type Lang } from "@/lib/i18n";
import { shortAddr, type GraphEdge, type GraphNode, type NodeRisk, type NodeType } from "@/lib/risk/graph";
import { graphTxTime } from "@/lib/risk/graph-timeline";
import { BRAND } from "@/lib/site/config";
import type { NodeMark } from "@/lib/ui/palette";
import { untrustedText } from "@/shared/untrusted-text";
import { nodeId } from "@/core/cases/desk-fields";

/*
 * The report inside the graph (wave G2, 05-app.md §д, ADR-046). The owner composes it next to the canvas; the composition is
 * the `graphReport` block of the case document and is saved with the version. The PDF is drawn on request from one saved
 * version and is not stored, so a version always gives the same content. The report computes nothing: it shows the public
 * check of each address as it was saved, never a score of its own. Personal list matches never reach it (C-33).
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

/** TA-3 (C-33): the one function that cuts personal list matches out of a version, at any depth, before anything is drawn. */
export function withoutPersonalMatches<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutPersonalMatches) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "personalMatches")
    .map(([key, item]) => [key, withoutPersonalMatches(item)])) as T;
}

/** TA-1: the name of the file says what it is: a graph report of one case version. */
export const graphReportFilename = (caseId: string, version: number) => `nexus-graph-report-${caseId}-v${version}.pdf`;

export type GraphReportContent = {
  lang: Lang;
  /** TA-1: on every page. */
  mark: string;
  heading: string;
  title: string;
  caseId: string;
  version: number;
  versionCreatedAt: string;
  /** TA-7: the stored SHA-256 of the version text; the route gives the file out only when the text still matches it. */
  sha256: string;
  conclusion: string[];
  scheme: {
    nodes: { id: string; x: number; y: number; label: string; risk: NodeRisk; type: NodeType; ring?: NodeMark }[];
    /** `color`: the owner's colour of the connection, a checked #rrggbb. */
    edges: { id: string; from: string; to: string; transfer: boolean; incoming: boolean; color?: string }[];
    hypotheses: { from: string; to: string }[];
    groups: { id: string; name: string; color: NodeMark; members: string[] }[];
  };
  nodes: { shown: number; total: number; graph: number };
  addresses: { address: string; network: string; name?: string; service?: string; check: string; note?: string }[];
  transfers?: { rows: { from: string; to: string; asset: string; amount: string; at: string; txId: string }[]; total: number };
  notes?: { rows: { text: string; hypothesis?: string; transfer?: string }[]; total: number };
  coverage: string[];
};

const clean = (value: string | undefined, max: number) => value ? untrustedText(value, max) : "";
const utc = (at: string | number) => new Date(at).toISOString().slice(0, 16).replace("T", " ") + " UTC";

/**
 * What the PDF of one saved version shows, in plain text only (C-16): every string of the document passes untrustedText
 * (C-15). The composition comes from the version; a version without one gets the default.
 */
export function graphReportContent(view: CaseView, lang: Lang): GraphReportContent {
  const ru = lang === "ru";
  const document: CaseDocument = withoutPersonalMatches(view.document);
  const graph = caseDossierGraph(document);
  const report = reportOnGraph(document.graphReport, new Set(graph.nodes.map(node => node.id))) ?? defaultGraphReport(document.title);
  const { ids, total } = graphReportNodes(graph, document.nodeViews, report);
  const shown = new Set(ids);
  const nodes = graph.nodes.filter(node => shown.has(node.id));
  const edges = graph.edges.filter(edge => shown.has(edge.source) && shown.has(edge.target));
  const views = document.nodeViews ?? {};
  const name = (node: GraphNode) => clean(views[node.id]?.label, 60) || undefined;
  const assessments = new Map((graph.assessments ?? []).map(item => [item.chain + ":" + item.address, item]));
  const dict = getDict(lang);

  const unchecked: string[] = [];
  const sources: string[] = [];
  const addresses = nodes.flatMap(node => {
    if (!node.address || node.type === "entity") return [];
    const address = clean(node.address, 100);
    const chain = chainByFormat(node.address);
    const assessment = chain && assessments.get(chain + ":" + node.address);
    const service = node.label !== shortAddr(node.address) ? clean(node.label, 120) : "";
    if (!assessment) unchecked.push(address);
    else {
      const statuses = assessment.quality?.sources?.map(({ id, status }) => sourceDisplayName(id, assessment.chain, lang) + ": "
        + (status === "checked" ? (ru ? "проверено" : "checked") : status === "unavailable" ? (ru ? "не проверено" : "not checked") : (ru ? "недоступно" : "unavailable")));
      sources.push(`${shortAddr(address)} · ${utc(assessment.generatedAt)} · ${statuses?.join("; ") || (ru ? "статусы источников не записаны" : "source statuses not recorded")}`);
    }
    const check = !assessment ? (ru ? "Публичной проверки в этой версии нет" : "No public check in this version")
      : [(ru ? "Публичная проверка на дату " : "Public check as of ") + assessment.generatedAt.slice(0, 10),
        assessment.score === null ? (ru ? "данных недостаточно" : "insufficient data")
          : (assessment.level ? dict.level[assessment.level] + ", " : "") + (ru ? `балл ${assessment.score} из 100` : `score ${assessment.score} of 100`),
        assessment.methodologyVersion && (ru ? "методика " : "methodology ") + clean(assessment.methodologyVersion, 40),
        assessment.complete === false && (ru ? "неполный охват" : "partial coverage")].filter(Boolean).join(" · ");
    const note = report.notes ? clean(views[node.id]?.note, 300) : "";
    return [{ address, network: chain ? chainLabel(chain) : "—", name: name(node), service: service || undefined, check, ...(note && { note }) }];
  });

  const transfers = report.transfers ? caseEvidenceTransfers({ ...graph, edges })
    .sort((a, b) => (graphTxTime(a) ?? Infinity) - (graphTxTime(b) ?? Infinity) || a.txId.localeCompare(b.txId)) : undefined;
  const notes = report.notes ? document.annotations ?? [] : undefined;

  return {
    lang,
    mark: ru ? `Рабочий документ автора. Это не публичный отчёт ${BRAND.name.ru} и не юридическое заключение.`
      : `Author's working document. This is not a public ${BRAND.name.en} report and not a legal opinion.`,
    heading: `${BRAND.name[lang]}. ${ru ? "Отчёт по графу" : "Graph report"}`,
    title: clean(report.title, GRAPH_REPORT_LIMITS.title) || clean(document.title, GRAPH_REPORT_LIMITS.title) || (ru ? "Без названия" : "Untitled"),
    caseId: view.item.id, version: view.version, versionCreatedAt: view.versionCreatedAt, sha256: view.sha256 ?? "",
    conclusion: report.conclusion.slice(0, GRAPH_REPORT_LIMITS.conclusion).split(/\n+/).map(line => clean(line, GRAPH_REPORT_LIMITS.conclusion)).filter(Boolean),
    scheme: {
      nodes: nodes.map(node => ({ id: node.id, x: node.x, y: node.y, label: name(node) ?? clean(node.label, 60), risk: node.risk, type: node.type,
        ...(document.nodeColors?.[node.id] && { ring: document.nodeColors[node.id] }) })),
      edges: edges.map(edge => {
        const color = caseConnectionColor(document, edge);
        return { id: edge.id, from: edge.source, to: edge.target, transfer: edge.kind === "transfer", incoming: edge.direction === "in",
          ...(color && /^#[0-9a-f]{6}$/.test(color) && { color }) };
      }),
      hypotheses: (notes ?? []).flatMap(note => note.hypothesis && shown.has("a:" + note.hypothesis.from) && shown.has("a:" + note.hypothesis.to)
        ? [{ from: "a:" + note.hypothesis.from, to: "a:" + note.hypothesis.to }] : []),
      groups: (document.groups ?? []).flatMap(group => {
        const members = group.members.filter(id => shown.has(id));
        return members.length ? [{ id: group.id, name: clean(group.name, 60), color: group.color, members }] : [];
      }),
    },
    nodes: { shown: ids.length, total, graph: graph.nodes.length },
    addresses,
    ...(transfers && { transfers: { total: transfers.length, rows: transfers.slice(0, GRAPH_REPORT_LIMITS.transfers).map(row => {
      const time = graphTxTime(row);
      return { from: clean(row.from, 100), to: clean(row.to, 100), asset: row.asset, amount: formatEvidenceAmount(row, ru ? "ru-RU" : "en-US"),
        at: time === undefined ? (ru ? "без даты" : "undated") : utc(time), txId: clean(row.txId, 100) };
    }) } }),
    ...(notes && { notes: { total: notes.length, rows: notes.slice(0, GRAPH_REPORT_LIMITS.notes).map(note => ({
      text: clean(note.text, 240),
      ...(note.hypothesis && { hypothesis: `${clean(note.hypothesis.from, 100)} → ${clean(note.hypothesis.to, 100)}` }),
      ...(note.transfer && { transfer: `${note.transfer.asset} · ${clean(note.transfer.from, 100)} → ${clean(note.transfer.to, 100)} · ${clean(note.transfer.txId, 100)}` }),
    })) } }),
    coverage: [
      ru ? "Последовательность переводов. Это не доказывает, что это те же деньги." : "A sequence of transfers. It does not prove that the money is the same.",
      ru ? "Балл и уровень — публичной проверки на дату её сохранения в кейсе. Отчёт их не пересчитывает и своего балла не даёт."
        : "Scores and levels are those of the public check on the date it was saved in the case. The report does not recompute them and has no score of its own.",
      ...(sources.length ? [ru ? "Списки и источники на дату каждой проверки:" : "Lists and sources as of each check:", ...sources] : []),
      ...(unchecked.length ? [(ru ? "Без сохранённой публичной проверки, адресов: " : "Addresses without a saved public check: ") + unchecked.length] : []),
      ru ? "Не проверялось: связи за пределами сохранённых отчётов этой версии и владельцы адресов. Совпадения с личными списками в отчёт не входят."
        : "Not checked: links outside the saved reports of this version, and who owns the addresses. Personal list matches are not part of this report.",
    ],
  };
}
