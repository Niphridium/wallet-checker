import { Fragment } from "react";
import { Circle, Document, Line, Page, Polygon, Rect, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
// Registers the report fonts (Inter, Cormorant Garamond, JetBrains Mono) with react-pdf, as for the dossier.
import "@/lib/pdf/ReportDocument";
import { FONT, GRAPH, NODE_MARKS, PALETTE } from "@/lib/ui/palette";
import type { GraphReportContent } from "./graph-report";

/*
 * The PDF of the graph report (wave G2, ADR-046). Plain text only (C-16): no links and no pictures; the scheme is drawn
 * here from the saved coordinates with circles, lines and labels. The mark stands on every page (TA-1).
 */
const s = StyleSheet.create({
  page: { paddingHorizontal: 42, paddingTop: 58, paddingBottom: 50, fontFamily: FONT.sans, fontSize: 8.5, color: PALETTE.ink, lineHeight: 1.4 },
  mark: { position: "absolute", top: 22, left: 42, right: 42, fontSize: 7.5, fontWeight: 600, color: PALETTE.dangerText },
  footer: { position: "absolute", top: 808, left: 42, right: 42, fontSize: 7.5, color: PALETTE.inkSoft },
  heading: { fontSize: 9, fontWeight: 600, color: PALETTE.inkSoft, marginBottom: 4 },
  title: { fontFamily: FONT.display, fontSize: 24, fontWeight: 600, lineHeight: 1.15, marginBottom: 8 },
  section: { fontSize: 13, fontWeight: 600, lineHeight: 1.2, marginTop: 14, marginBottom: 6 },
  muted: { color: PALETTE.inkSoft },
  mono: { fontFamily: [FONT.mono, FONT.sans], fontSize: 7.5 },
  row: { paddingVertical: 4, borderBottomWidth: 0.5, borderColor: PALETTE.rule },
  paragraph: { marginBottom: 4 },
});
const W = 511;
const MAX_H = 500;
const RISK_FILL = { high: GRAPH.riskHigh, medium: GRAPH.riskMedium, low: GRAPH.riskLow, none: GRAPH.nodeFill } as const;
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
    r: node.type === "address" ? 7 : 4.5, node }]));
  const frames = scheme.groups.map(group => {
    const points = group.members.flatMap(id => at.get(id) ?? []);
    const left = Math.min(...points.map(p => p.x)) - 16, right = Math.max(...points.map(p => p.x)) + 16;
    const top = Math.min(...points.map(p => p.y)) - 14, bottom = Math.max(...points.map(p => p.y)) + 20;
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
  return <View style={{ borderWidth: 0.75, borderColor: PALETTE.rule, borderRadius: 6 }}>
    <Svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
      {frames.map(frame => <Rect key={frame.id} x={frame.left} y={frame.top} width={frame.width} height={frame.height} rx={6} ry={6}
        fill="none" stroke={NODE_MARKS[frame.color]} strokeWidth={1} />)}
      {scheme.edges.map(edge => {
        const a = at.get(edge.from), b = at.get(edge.to);
        if (!a || !b) return null;
        return edge.transfer ? arrow(a, b, edge.color ?? (edge.incoming ? GRAPH.edge : PALETTE.brand), false, edge.id)
          : <Line key={edge.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={GRAPH.nodeBorder} strokeWidth={0.6} strokeDasharray="2,2" />;
      })}
      {scheme.hypotheses.map(({ from, to }) => {
        const a = at.get(from), b = at.get(to);
        return a && b ? arrow(a, b, PALETTE.accent, true, "h:" + from + ":" + to) : null;
      })}
      {[...at.values()].map(({ x, y, r, node }) => <Fragment key={node.id}>
        {node.ring && <Circle cx={x} cy={y} r={r + 2.4} fill="none" stroke={NODE_MARKS[node.ring]} strokeWidth={1.6} />}
        {node.type === "entity" ? <Rect x={x - 6} y={y - 4} width={12} height={8} rx={2} ry={2} fill={PALETTE.surface}
          stroke={node.risk === "high" ? GRAPH.riskHigh : GRAPH.entity} strokeWidth={1} />
          : <Circle cx={x} cy={y} r={r} fill={RISK_FILL[node.risk]} stroke={node.type === "address" ? PALETTE.ink : GRAPH.nodeBorder}
            strokeWidth={node.type === "address" ? 1.4 : 0.7} />}
      </Fragment>)}
    </Svg>
    {frames.map(frame => <Text key={frame.id} style={{ position: "absolute", left: frame.left + 4, top: frame.top + 2, maxWidth: Math.max(60, frame.width - 8),
      fontSize: 6.2, fontWeight: 600, color: NODE_MARKS[frame.color] }}>{frame.name}</Text>)}
    {[...at.values()].map(({ x, y, r, node }) => <Text key={node.id} style={{ position: "absolute", left: x - 40, top: y + r + 2, width: 80,
      textAlign: "center", fontSize: 5.6, fontFamily: [FONT.mono, FONT.sans], color: PALETTE.ink }}>{node.label.slice(0, 26)}</Text>)}
  </View>;
}

export function GraphReportDocument({ content }: { content: GraphReportContent }) {
  const ru = content.lang === "ru";
  const { nodes, transfers, notes } = content;
  const utc = (at: string) => `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
  const version = `${ru ? "Версия" : "Version"} ${content.version}`;
  return <Document creationDate={new Date(content.versionCreatedAt)} title={`${content.heading} · ${content.title}`}
    subject={`${content.caseId} · ${version}`} language={content.lang}>
    <Page size="A4" style={s.page}>
      <Text fixed style={s.mark}>{content.mark}</Text>
      <Text fixed style={s.footer} render={({ pageNumber, totalPages }) => `${content.heading} · ${content.caseId} · ${version} · ${pageNumber} / ${totalPages}`} />
      <Text style={s.heading}>{content.heading}</Text>
      <Text style={s.title} hyphenationCallback={breakWords}>{content.title}</Text>
      <Text>{ru ? "Кейс" : "Case"} · <Text style={s.mono}>{content.caseId}</Text></Text>
      <Text>{version} · {utc(content.versionCreatedAt)}</Text>
      <Text>{ru ? "SHA-256 версии" : "Version SHA-256"} · <Text style={s.mono}>{content.sha256 || "—"}</Text></Text>

      <Text style={s.section} minPresenceAhead={30}>{ru ? "Вывод автора" : "Author's conclusion"}</Text>
      {content.conclusion.length ? content.conclusion.map((line, index) => <Text key={index} style={s.paragraph} hyphenationCallback={breakWords}>{line}</Text>)
        : <Text style={s.muted}>{ru ? "Вывод не записан." : "No conclusion recorded."}</Text>}
      <Text style={s.muted}>— {ru ? "Вывод автора" : "Author's conclusion"}, {version.toLowerCase()}</Text>

      <View wrap={false}>
      <Text style={s.section}>{ru ? "Схема" : "Scheme"}</Text>
      <Text style={[s.muted, s.paragraph]}>{nodes.shown < nodes.total ? (ru ? `Показано ${nodes.shown} из ${nodes.total} узлов. ` : `Showing ${nodes.shown} of ${nodes.total} nodes. `)
        : (ru ? `Узлов: ${nodes.shown} из ${nodes.graph} в графе. ` : `Nodes: ${nodes.shown} of ${nodes.graph} in the graph. `)}
        {ru ? "Стрелка — направление перевода, цвета — как на холсте; пунктирная стрелка — гипотеза автора; рамка — группа; кольцо — цвет узла."
          : "An arrow shows the direction of a transfer, in the canvas colours; a dashed arrow is an author's hypothesis; a box is a group; a ring is a node colour."}</Text>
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
