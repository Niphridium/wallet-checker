import type { EdgeSingular, NodeSingular, Stylesheet } from "cytoscape";
import { graphNetworkBadges } from "@/lib/risk/graph-network-badge";
import { GRAPH, NODE_MARKS, THEME, type NodeMark, type Theme } from "@/lib/ui/palette";

export type GraphCanvasLook = {
  /** Тема: стол тёмный, страница отчёта и выгруженные картинки светлые. */
  theme: Theme;
  workspace: boolean;
  /** Вид «поток»: без колонок, сумма вдоль стрелки. */
  flow: boolean;
  /** Стол расследования: группы, цвета узлов, отметка нескольких узлов. */
  desk: boolean;
  font: string;
};

/** Кольцо вокруг узла с зазором. В типах Cytoscape этих свойств ещё нет, поэтому правило собирает rule(). */
const ring = (color: string, width = 2, offset = 3) => ({ "outline-color": color, "outline-width": width, "outline-offset": offset });
const rule = (selector: string, style: Record<string, unknown>) => ({ selector, style }) as Stylesheet;

/**
 * Плавная линия карты отчёта: выходит из узла и входит в узел по горизонтали, поэтому стрелка не прячется под подпись.
 * Две точки изгиба стоят посередине между узлами, на высоте каждого из них; Cytoscape ждёт их долей пути и отступом от прямой.
 */
function bend(edge: EdgeSingular) {
  const from = edge.source().position(), to = edge.target().position();
  const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy) || 1;
  const along = dx * dx / 2 / length ** 2, aside = dx * dy / 2 / length;
  return { weights: [along, 1 - along], distances: [-aside, aside] };
}

/**
 * Вид холста графа («Chain Intelligence»): кошелёк — серый круг, сервис — синий скруглённый квадрат, санкции и заморозка —
 * красная заливка с кольцом, лицо или организация — пустая рамка. Риск — цвет обводки: средний жёлтый, высокий красный.
 * Проверяемый адрес крупнее и с кольцом цвета текста; выбранный узел и путь денег — цвет знака. Порядок правил важен:
 * нижнее перекрывает верхнее.
 */
export function graphCanvasStyle({ theme, workspace, flow, desk, font }: GraphCanvasLook): Stylesheet[] {
  const g = GRAPH[theme];
  const p = THEME[theme];
  const mark = (node: NodeSingular) => NODE_MARKS[theme][node.data("mark") as NodeMark];
  const edgeFont = workspace ? 13 : 12;
  return [
    rule("node", {
      "background-color": g.nodeFill, "border-width": 2, "border-color": g.nodeBorder,
      label: "data(canvasLabel)", color: g.label, "font-family": font, "font-size": workspace ? 14 : 13,
      // Подпись мельче 11 px на экране не рисуется: при малом масштабе остаются узлы и стрелки.
      "min-zoomed-font-size": 11, "text-valign": "bottom", "text-margin-y": 6,
      // The desk: two lines at most (the name, then the score), spaced so the first line stays inside its label box.
      // The public report keeps its own label spacing.
      ...(workspace && { "line-height": 1.25, "text-background-padding": "3px" }),
      "text-outline-color": g.labelBg, "text-outline-width": 3,
      width: workspace ? 32 : 24, height: workspace ? 32 : 24,
    }),
    rule("node.narrow-graph", { width: 40, height: 40, "font-size": 21 }),
    rule("node[glyph]", { "background-image": "data(glyph)", "background-width": "58%", "background-height": "58%" }),
    rule("node.graph-network-badge", { "background-width": "80%", "background-height": "35%" }),
    rule('node.graph-network-badge[network = "tron"]', { "background-image": graphNetworkBadges.tron }),
    rule('node.graph-network-badge[network = "bitcoin"]', { "background-image": graphNetworkBadges.bitcoin }),
    rule("node.graph-category-icon", { "background-image": "data(icon)", "background-width": "100%", "background-height": "100%" }),
    rule("node[address]", { "text-wrap": "wrap", "text-overflow-wrap": "anywhere", "text-max-width": "260px" }),
    rule('node[type = "address"]', { width: 46, height: 46, "font-size": workspace ? 16 : 14, "font-weight": 600 }),
    rule("node[address].narrow-graph", { "text-max-width": "280px" }),
    rule('node[type = "address"].narrow-graph', { width: 54, height: 54, "font-size": 23 }),
    rule("edge", {
      width: "data(w)", "line-color": g.edge, "curve-style": "bezier",
      label: "data(label)", "font-family": font, "font-size": edgeFont,
      // Суммы на стрелках при малом масштабе скрываются.
      "min-zoomed-font-size": 11, color: g.labelSoft,
      "text-background-color": g.labelBg, "text-background-opacity": 0.9, "text-background-padding": "2px", "text-rotation": "autorotate",
    }),
    rule("edge.narrow-graph", { "font-size": 20 }),
    rule('edge[kind = "transfer"]', { "target-arrow-shape": "triangle", "target-arrow-color": flow ? g.edge : g.outflow,
      "line-color": flow ? g.edge : g.outflow, "arrow-scale": flow ? 1.5 : 1, "overlay-padding": 8 }),
    rule('edge[kind = "transfer"][direction = "in"]', { "target-arrow-color": g.edge, "line-color": g.edge }),
    rule('edge[kind][kind != "transfer"][kind != "owner"][kind != "wallet"]', { "line-color": g.nodeBorder, "target-arrow-shape": "triangle",
      "target-arrow-color": g.nodeBorder, "arrow-scale": 0.8 }),
    rule('edge[kind = "owner"]', { "line-color": g.riskHigh, width: 2.5, "line-style": "dashed", color: g.label }),
    rule('edge[kind = "wallet"]', { "line-color": g.riskHigh, width: 1.5, "line-style": "dotted" }),
    ...(flow ? [
      rule("node[address]", { "font-size": 14 }),
      rule("node[address].narrow-graph", { "font-size": 13, "text-valign": "center", "text-halign": "right", "text-margin-x": 7, "text-margin-y": 0 }),
      rule('edge[kind = "transfer"]', { "control-point-step-size": 85, "text-rotation": "none", "font-weight": 500 }),
      rule('edge.narrow-graph[kind = "transfer"]', { "font-size": 12 }),
    ] : [
      // Вид «колонки»: подпись под узлом, плавные стрелки, сумма на линии. Одиночный перевод — прямая стрелка, встречные — две дуги.
      rule("node[address]", { width: workspace ? 44 : 38, height: workspace ? 44 : 38, "text-outline-width": 0,
        "text-background-color": g.labelBg, "text-background-opacity": 0.92, "text-background-padding": workspace ? "3px" : "2px",
        "font-size": edgeFont, "font-weight": 500, "text-margin-y": 7, "line-height": workspace ? 1.25 : 1.2 }),
      rule('node[type = "address"]', { width: workspace ? 60 : 54, height: workspace ? 60 : 54, "font-weight": 600, "font-size": workspace ? 15 : 13 }),
      rule('edge[kind = "transfer"]', { "control-point-step-size": 70, "line-color": g.edge, "target-arrow-color": g.edge, "arrow-scale": 1.4,
        color: g.label, "font-weight": 500, "text-rotation": "none", "text-background-opacity": 0.92 }),
      // Сумма — у дальнего от проверяемого адреса конца. На столе её ставит spaceTransferLabels: выгрузка SVG читает только label.
      ...(workspace ? [] : [
        rule('edge[labelAt = "source"]', { label: "", "source-label": "data(label)", "source-text-offset": 82 }),
        rule('edge[labelAt = "target"]', { label: "", "target-label": "data(label)", "target-text-offset": 82 }),
      ]),
      rule("edge[smooth]", { "curve-style": "unbundled-bezier", "edge-distances": "node-position",
        "control-point-weights": (edge: EdgeSingular) => bend(edge).weights, "control-point-distances": (edge: EdgeSingular) => bend(edge).distances }),
      rule('edge[kind = "owner"]', { "line-color": g.entity, "text-background-opacity": 1 }),
    ]),
    // Вид узла, затем риск, затем состояние.
    rule('node[type = "address"]', ring(g.root, 2, 4)),
    rule('node[category = "service"]', { shape: "round-rectangle", "background-color": g.service, "border-color": g.serviceBorder }),
    rule('node[risk = "medium"]', { "border-color": g.riskMedium, "border-width": 4 }),
    rule('node[risk = "high"]', { "border-color": g.riskHigh, "border-width": 4 }),
    rule('node[category = "ofac"], node[category = "frozen"]', { "background-color": g.critical, "border-color": g.critical, ...ring(g.riskHigh) }),
    rule('node[type = "entity"]', { shape: "round-rectangle", width: "data(labelWidth)", height: 30, padding: "10px", "text-valign": "center", "text-margin-y": 0,
      "font-size": 12, "font-weight": 600, "background-color": g.canvas, "border-width": 2, "border-color": g.entity, "text-outline-width": 0 }),
    rule('node[type = "entity"][risk = "high"]', { "border-color": g.riskHigh, "border-width": 3 }),
    rule("node.case-annotation", {
      label: "data(label)", shape: "round-rectangle", width: "data(cardWidth)", height: "data(cardHeight)",
      "background-color": g.note, "border-color": g.noteBorder, "border-width": 1, "text-valign": "center", "text-margin-y": 0, "text-outline-width": 0,
      // syncAnnotations wraps the lines itself; the padding keeps the first line inside the label box.
      "text-wrap": "wrap", "text-max-width": "240px", "line-height": 1.3, "text-background-padding": "4px", "font-size": 15, "font-weight": 500, "z-index": 12,
    }),
    rule("edge.case-hypothesis", { "line-style": "dashed", "line-color": g.path, color: g.label, "target-arrow-shape": "vee", "target-arrow-color": g.path,
      "curve-style": "unbundled-bezier", "control-point-distances": [38] }),
    rule("edge.auto-amount", { "text-rotation": "none", "font-size": "data(autoAmountSize)", "text-events": "yes", "z-index": 2,
      "text-margin-x": (edge: EdgeSingular) => edge.data("autoAmountX"), "text-margin-y": (edge: EdgeSingular) => edge.data("autoAmountY") }),
    rule("edge.crowded-label", { "text-opacity": 0, "text-events": "no", "z-index": 0 }),
    rule("edge.peer-link", { "curve-style": "unbundled-bezier", "control-point-distances": [flow ? -125 : -52], "control-point-weights": [0.5],
      "target-arrow-shape": "triangle", "target-arrow-color": g.peerLink, "line-color": g.peerLink, "arrow-scale": 1.35, width: 2.5, label: "data(label)",
      "font-size": 12, "text-background-opacity": 0.95, color: g.label, "z-index": 4 }),
    ...(desk ? [
      // Desk: a node colour is a ring under the node; an open group is a box, a closed one a single node.
      rule("node[mark]", { "underlay-color": mark, "underlay-opacity": 1, "underlay-padding": 5, "underlay-shape": "ellipse" }),
      rule('node[mark][type = "entity"], node[mark][category = "service"]', { "underlay-shape": "round-rectangle" }),
      rule("node.desk-group", { shape: "round-rectangle", "background-color": mark, "background-opacity": 0.1, "border-color": mark, "border-width": 1.5,
        "underlay-opacity": 0, padding: "26px", "text-valign": "top", "text-halign": "center", "text-margin-y": -4, "font-size": 13, "font-weight": 600,
        "text-outline-width": 0, "text-background-color": g.labelBg, "text-background-opacity": 0.92 }),
      rule("node.desk-group-node", { shape: "round-rectangle", width: 64, height: 40, "background-color": g.canvas, "border-color": mark, "border-width": 3,
        "underlay-opacity": 0, "font-weight": 600, "text-outline-width": 0, "text-background-color": g.labelBg, "text-background-opacity": 0.92 }),
      rule("node.desk-time-header", { width: 1, height: 1, "background-opacity": 0, "border-width": 0, events: "no", "text-valign": "center", "text-margin-y": 0,
        "font-size": 13, "font-weight": 600, color: g.labelSoft, "text-outline-width": 0, "text-background-color": p.surface2, "text-background-opacity": 1,
        "text-background-shape": "roundrectangle", "text-background-padding": "6px" }),
      rule("node.desk-picked", { "overlay-color": g.selected, "overlay-opacity": 0.2, "overlay-padding": 7 }),
    ] : []),
    rule(".graph-context", { opacity: 0.26 }),
    rule("node.graph-note", { "text-background-color": p.surface2, "text-background-opacity": 1, "text-background-padding": "4px" }),
    rule("node.graph-pinned", { ...ring(g.labelSoft, 1.5), "outline-style": "dashed" }),
    rule("node.graph-path", { opacity: 1, ...ring(g.path), "outline-style": "solid" }),
    rule("edge.graph-path", { opacity: 1, "line-color": g.path, "target-arrow-color": g.path, color: g.label, "z-index": 10 }),
    rule("node.arrow-candidate", { opacity: 1 }),
    rule("node.arrow-destination", { "overlay-color": g.path, "overlay-padding": 8, "overlay-opacity": 0.3 }),
    rule("node:selected", { ...ring(g.selected, 2.5, 4), "outline-style": "solid", "overlay-color": g.selected, "overlay-opacity": 0.1, "overlay-shape": "ellipse", "overlay-padding": 8 }),
    // Цвет узла сам рисует кольцо 5 px: всё, что снаружи, отступает дальше.
    ...(desk ? [rule("node[mark]", { "outline-offset": 7 })] : []),
    rule('edge[kind = "transfer"]:selected', { "line-color": g.selected, "target-arrow-color": g.selected, color: g.label, "overlay-opacity": 0.12, ...(!flow && { width: 4 }) }),
    rule("edge[analystColor]", { "line-color": "data(analystColor)", "target-arrow-color": "data(analystColor)" }),
    rule("edge[analystColor].graph-path", { "overlay-color": g.path, "overlay-opacity": 0.35, "overlay-padding": 4 }),
  ];
}
