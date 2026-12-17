import { Fragment } from "react";
import { Circle, Document, Line, Page, Polygon, Rect, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
// The import also registers the report fonts with react-pdf, as for the dossier.
import { AddressNode, BrandLine, captionWidth, graphCategories, NodeCaption } from "@/lib/pdf/ReportDocument";
import { chainByFormat } from "@/lib/chains/address";
import { chainLabel } from "@/lib/chains/chain";
import { caseConnectionColor, caseDossierGraph } from "@/lib/cases/dossier";
import { caseEvidenceTransfers, formatEvidenceAmount } from "@/lib/cases/evidence";
import type { CaseDocument, CaseView } from "@/lib/cases/model";
import { getDict, sourceDisplayName, type Lang } from "@/lib/i18n";
import type { CounterpartyCategory, GraphNode, NodeRisk, NodeType } from "@/lib/risk/graph";
import { graphTxTime } from "@/lib/risk/graph-timeline";
import { BRAND } from "@/lib/site/config";
import { FONT, GRAPH, NODE_MARKS, REPORT, type NodeMark } from "@/lib/ui/palette";
import { untrustedText } from "@/shared/untrusted-text";
import { shortAddr } from "@/shared/short-addr";
import { decisionRows, type CaseDecision } from "./decision";
import { defaultGraphReport, GRAPH_REPORT_LIMITS, graphReportNodes, reportOnGraph } from "./graph-report";

/*
 * The PDF of the graph report (wave G2, ADR-046): what one saved version shows, and how it is drawn. Plain text only (C-16):
 * no links and no pictures; the scheme is drawn from the saved coordinates with circles, lines and labels. The mark stands
 * on every page (TA-1). The report computes nothing: it shows the public check of each address as it was saved.
 */

/** TA-3 (C-33): the one function that cuts personal list matches out of a version, at any depth, before anything is drawn. */
export function withoutPersonalMatches<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutPersonalMatches) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "personalMatches")
    .map(([key, item]) => [key, withoutPersonalMatches(item)])) as T;
}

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
  /** Core test 7: the header of the case at export time and, for a closed case, its decision row, as every export prints it. */
  decision: [string, string][];
  conclusion: string[];
  scheme: {
    nodes: { id: string; x: number; y: number; label: string; risk: NodeRisk; type: NodeType; category?: CounterpartyCategory; ring?: NodeMark }[];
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
 * (C-15). The composition comes from the version; a version without one gets the default. `decision` is the case as it is
 * now, which the dossier route reads for every format.
 */
export function graphReportContent(view: CaseView, lang: Lang, decision: CaseDecision): GraphReportContent {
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
  const categories = graphCategories(graph);

  const unchecked: string[] = [];
  const sources: string[] = [];
  const assessmentOf = (node: GraphNode) => {
    const chain = node.address && chainByFormat(node.address);
    return chain ? assessments.get(chain + ":" + node.address) : undefined;
  };
  // Addresses with a saved public check come first; the graph order stays within each part.
  const addresses = [...nodes].sort((a, b) => Number(Boolean(assessmentOf(b))) - Number(Boolean(assessmentOf(a)))).flatMap(node => {
    if (!node.address || node.type === "entity") return [];
    const address = clean(node.address, 100);
    const chain = chainByFormat(node.address);
    const assessment = assessmentOf(node);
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
    decision: decisionRows(decision, lang).map(([label, value]) => [label, clean(value, 2_100)]),
    conclusion: report.conclusion.slice(0, GRAPH_REPORT_LIMITS.conclusion).split(/\n+/).map(line => clean(line, GRAPH_REPORT_LIMITS.conclusion)).filter(Boolean),
    scheme: {
      nodes: nodes.map(node => ({ id: node.id, x: node.x, y: node.y, label: name(node) ?? clean(node.label, 60), risk: node.risk, type: node.type,
        category: categories.get(node.id),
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

const s = StyleSheet.create({
  page: { paddingHorizontal: 42, paddingTop: 58, paddingBottom: 50, fontFamily: FONT.sans, fontSize: 8.5, color: REPORT.ink, lineHeight: 1.4 },
  mark: { position: "absolute", top: 22, left: 42, right: 42, flexDirection: "row", justifyContent: "space-between", alignItems: "center", fontSize: 7.5, fontWeight: 600, color: REPORT.warnText },
  footer: { position: "absolute", top: 808, left: 42, right: 42, fontSize: 7.5, color: REPORT.inkSoft },
  heading: { fontSize: 9, fontWeight: 600, color: REPORT.inkSoft, marginBottom: 4 },
  title: { fontFamily: [FONT.serif, FONT.sans], fontSize: 22, fontWeight: 500, lineHeight: 1.2, marginBottom: 8 },
  section: { fontSize: 13, fontWeight: 600, lineHeight: 1.2, marginTop: 14, marginBottom: 6 },
  muted: { color: REPORT.inkSoft },
  mono: { fontFamily: [FONT.mono, FONT.sans], fontSize: 7.5 },
  row: { paddingVertical: 4, borderBottomWidth: 0.5, borderColor: REPORT.rule },
  finding: { marginBottom: 4, fontFamily: [FONT.serif, FONT.sans], fontSize: 11, lineHeight: 1.45 },
  paragraph: { marginBottom: 4 },
});
const W = 511;
const MAX_H = 500;
const G = GRAPH.report;
const MARKS = NODE_MARKS.report;
// Long words (addresses, hashes) break anywhere rather than run off the page.
const breakWords = (word: string) => word.match(/.{1,40}/gu) ?? [word];

function Scheme({ scheme }: { scheme: GraphReportContent["scheme"] }) {
  const { nodes } = scheme;
  if (!nodes.length) return <Text style={s.muted}>—</Text>;
  const xs = nodes.map(node => node.x), ys = nodes.map(node => node.y);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const width = Math.max(...xs) - minX, height = Math.max(...ys) - minY;
  const padX = 56, padY = 34;
  const k = Math.min((W - 2 * padX) / Math.max(1, width), (MAX_H - 2 * padY) / Math.max(1, height), 1.4);
  const H = Math.max(120, height * k + 2 * padY);
  const offsetX = (W - width * k) / 2, offsetY = (H - height * k) / 2;
  const at = new Map(nodes.map(node => [node.id, { x: (node.x - minX) * k + offsetX, y: (node.y - minY) * k + offsetY,
    r: node.type === "address" ? 7 : 4.5, label: node.label.slice(0, 26), node }]));
  const frames = scheme.groups.map(group => {
    const points = group.members.flatMap(id => at.get(id) ?? []);
    // Wide and high enough for the captions of the nodes; the name of the group stands above the frame.
    const reach = (p: typeof points[number]) => Math.max(14, captionWidth(p.label, 5.6) / 2 + 5);
    const left = Math.min(...points.map(p => p.x - reach(p))), right = Math.max(...points.map(p => p.x + reach(p)));
    const top = Math.min(...points.map(p => p.y)) - 20, bottom = Math.max(...points.map(p => p.y)) + 24;
    return { ...group, left, top, width: right - left, height: bottom - top };
  });
  const arrow = (a: { x: number; y: number }, b: { x: number; y: number; r: number }, color: string, dashed = false, key = "") => {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (!length) return null;
    const dx = (b.x - a.x) / length, dy = (b.y - a.y) / length;
    const tipX = b.x - dx * (b.r + 1.5), tipY = b.y - dy * (b.r + 1.5);
    const baseX = tipX - dx * 5, baseY = tipY - dy * 5;
    return <Fragment key={key}>
      <Line x1={a.x} y1={a.y} x2={baseX} y2={baseY} stroke={color} strokeWidth={dashed ? 1 : 0.9} strokeDasharray={dashed ? "3,2" : undefined} />
      <Polygon points={`${tipX},${tipY} ${baseX - dy * 2.5},${baseY + dx * 2.5} ${baseX + dy * 2.5},${baseY - dx * 2.5}`} fill={color} />
    </Fragment>;
  };
  return <View style={{ borderWidth: 0.75, borderColor: REPORT.rule, borderRadius: 6 }}>
    <Svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
      {frames.map(frame => <Rect key={frame.id} x={frame.left} y={frame.top} width={frame.width} height={frame.height} rx={6} ry={6}
        fill="none" stroke={MARKS[frame.color]} strokeWidth={1} />)}
      {scheme.edges.map(edge => {
        const a = at.get(edge.from), b = at.get(edge.to);
        if (!a || !b) return null;
        return edge.transfer ? arrow(a, b, edge.color ?? (edge.incoming ? G.edge : G.outflow), false, edge.id)
          : <Line key={edge.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={G.nodeBorder} strokeWidth={0.6} strokeDasharray="2,2" />;
      })}
      {scheme.hypotheses.map(({ from, to }) => {
        const a = at.get(from), b = at.get(to);
        return a && b ? arrow(a, b, G.path, true, "h:" + from + ":" + to) : null;
      })}
      {[...at.values()].map(({ x, y, r, node }) => <Fragment key={node.id}>
        {node.ring && <Circle cx={x} cy={y} r={r + 2.4} fill="none" stroke={MARKS[node.ring]} strokeWidth={1.6} />}
        {node.type === "entity" ? <Rect x={x - 6} y={y - 4} width={12} height={8} rx={2} ry={2} fill={G.canvas}
          stroke={node.risk === "high" ? G.riskHigh : G.entity} strokeWidth={1} />
          // The colour ring is the inner one: the ring of a checked or sanctioned address steps outside it.
          : <AddressNode x={x} y={y} r={r} gap={node.ring ? 4.4 : 2} checked={node.type === "address"} risk={node.risk} category={node.category} />}
      </Fragment>)}
    </Svg>
    {frames.map(frame => <Text key={frame.id} style={{ position: "absolute", left: frame.left + 2, top: frame.top - 10.5, maxWidth: Math.max(60, frame.width),
      fontSize: 6.2, fontWeight: 600, color: MARKS[frame.color] }}>{frame.name}</Text>)}
    {[...at.values()].map(({ x, y, r, label, node }) => <NodeCaption key={node.id} x={x} y={y} r={r + (node.ring ? 5 : 3)} height={H} size={5.6}
      peers={scheme.edges.flatMap(edge => (edge.from === node.id ? at.get(edge.to) : edge.to === node.id ? at.get(edge.from) : undefined) ?? [])}>{label}</NodeCaption>)}
  </View>;
}

export function GraphReportDocument({ content }: { content: GraphReportContent }) {
  const ru = content.lang === "ru";
  const { nodes, transfers, notes } = content;
  const version = `${ru ? "Версия" : "Version"} ${content.version}`;
  return <Document creationDate={new Date(content.versionCreatedAt)} title={`${content.heading} · ${content.title}`}
    subject={`${content.caseId} · ${version}`} language={content.lang}>
    <Page size="A4" style={s.page}>
      <View fixed style={s.mark}><Text>{content.mark}</Text><BrandLine /></View>
      <Text fixed style={s.footer} render={({ pageNumber, totalPages }) => `${content.heading} · ${content.caseId} · ${version} · ${pageNumber} / ${totalPages}`} />
      <Text style={s.heading}>{content.heading}</Text>
      <Text style={s.title} hyphenationCallback={breakWords}>{content.title}</Text>
      <Text>{ru ? "Кейс" : "Case"} · <Text style={s.mono}>{content.caseId}</Text></Text>
      <Text>{version} · {utc(content.versionCreatedAt)}</Text>
      <Text>{ru ? "SHA-256 версии" : "Version SHA-256"} · <Text style={s.mono}>{content.sha256 || "—"}</Text></Text>

      <Text style={s.section} minPresenceAhead={28}>{ru ? "Решение по кейсу" : "Case decision"}</Text>
      {content.decision.map(([label, value]) => <Text key={label} hyphenationCallback={breakWords}>{label} · {value}</Text>)}

      <Text style={s.section} minPresenceAhead={30}>{ru ? "Вывод автора" : "Author's conclusion"}</Text>
      {content.conclusion.length ? content.conclusion.map((line, index) => <Text key={index} style={s.finding} hyphenationCallback={breakWords}>{line}</Text>)
        : <Text style={s.muted}>{ru ? "Вывод не записан." : "No conclusion recorded."}</Text>}
      <Text style={s.muted}>— {ru ? "Вывод автора" : "Author's conclusion"}, {version.toLowerCase()}</Text>

      <View wrap={false}>
      <Text style={s.section}>{ru ? "Схема" : "Scheme"}</Text>
      <Text style={[s.muted, s.paragraph]}>{nodes.shown < nodes.total ? (ru ? `Показано ${nodes.shown} из ${nodes.total} узлов. ` : `Showing ${nodes.shown} of ${nodes.total} nodes. `)
        : (ru ? `Узлов: ${nodes.shown} из ${nodes.graph} в графе. ` : `Nodes: ${nodes.shown} of ${nodes.graph} in the graph. `)}
        {ru ? "Стрелка — направление перевода, цвета — как на холсте; пунктирная стрелка — гипотеза автора; рамка — группа; цветное кольцо — цвет узла. "
          : "An arrow shows the direction of a transfer, in the canvas colours; a dashed arrow is an author's hypothesis; a box is a group; a coloured ring is a node colour. "}
        {getDict(content.lang).pdf.graphLegend}</Text>
      <Scheme scheme={content.scheme} />
      </View>

      <Text style={s.section} minPresenceAhead={40}>{ru ? "Адреса" : "Addresses"}</Text>
      {!content.addresses.length && <Text style={s.muted}>—</Text>}
      {content.addresses.map(row => <View key={row.address} style={s.row} wrap={false}>
        <Text style={s.mono}>{row.network} · {row.address}</Text>
        {(row.name || row.service) && <Text>{[row.name && (ru ? "Название автора: " : "Author's name: ") + row.name,
          row.service && (ru ? "Метка сервиса из каталога: " : "Service label from the catalogue: ") + row.service].filter(Boolean).join(" · ")}</Text>}
        <Text>{row.check}</Text>
        {row.note && <Text style={s.muted} hyphenationCallback={breakWords}>{ru ? "Заметка автора: " : "Author's note: "}{row.note}</Text>}
      </View>)}

      {transfers && <>
        <Text style={s.section} minPresenceAhead={40}>{ru ? "Переводы" : "Transfers"}</Text>
        <Text style={s.muted}>{transfers.rows.length < transfers.total ? (ru ? `Показаны ${transfers.rows.length} из ${transfers.total}, от ранних к поздним.`
          : `Showing ${transfers.rows.length} of ${transfers.total}, earliest first.`)
          : (ru ? `Всего ${transfers.total}, от ранних к поздним.` : `${transfers.total} in all, earliest first.`)}</Text>
        {transfers.rows.map((row, index) => <View key={index} style={s.row} wrap={false}>
          <Text>{row.at} · {row.amount} · <Text style={s.mono}>{row.txId}</Text></Text>
          <Text style={s.mono}>{row.from} → {row.to}</Text>
        </View>)}
      </>}

      {notes && <>
        <Text style={s.section} minPresenceAhead={40}>{ru ? "Заметки" : "Notes"}</Text>
        {notes.rows.length < notes.total && <Text style={s.muted}>{ru ? `Показано ${notes.rows.length} из ${notes.total}.` : `Showing ${notes.rows.length} of ${notes.total}.`}</Text>}
        {!notes.rows.length && <Text style={s.muted}>—</Text>}
        {notes.rows.map((row, index) => <View key={index} style={s.row} wrap={false}>
          <Text hyphenationCallback={breakWords}>{[`A${index + 1}`, row.hypothesis && (ru ? "гипотеза автора" : "author's hypothesis"), row.text].filter(Boolean).join(" · ")}</Text>
          {row.hypothesis && <Text style={s.mono}>{row.hypothesis}</Text>}
          {row.transfer && <Text style={s.mono}>{ru ? "Перевод" : "Transfer"} · {row.transfer}</Text>}
        </View>)}
      </>}

      <Text style={s.section} minPresenceAhead={40}>{ru ? "Охват" : "Coverage"}</Text>
      {content.coverage.map((line, index) => <Text key={index} style={s.paragraph} hyphenationCallback={breakWords}>{line}</Text>)}
    </Page>
  </Document>;
}
