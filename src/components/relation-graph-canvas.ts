import type { Core } from "cytoscape";
import type { CaseAnnotation } from "@/lib/cases/annotations";
import { activeViewFilter, defaultGraphLabels, type CaseGraphView, type GraphLabelOptions } from "@/lib/cases/graph-view";
import type { CaseNodeViews } from "@/lib/cases/model";
import type { GraphEdge } from "@/lib/risk/graph";
import { wrapGraphText } from "@/lib/risk/graph-png";
import { graphConnectionCount } from "@/lib/risk/graph-transfer-filter";
import { FONT } from "@/lib/ui/palette";

export function canvasElementsForId(cy: Core, id: string) {
  const direct = cy.getElementById(id);
  return direct.empty() && id ? cy.edges().filter(edge => edge.data("connectionId") === id) : direct;
}
export function transferArrowLabel(edge: GraphEdge, amount: string, individual: boolean, ru: boolean) {
  const measure = graphConnectionCount(edge);
  if (!measure) return individual ? (ru ? "Итого " : "Total ") + amount : amount + " (?)";
  if (individual && measure.exact && measure.count === 1) return amount;
  return amount + " (" + (measure.exact ? "×" : "≥") + measure.count.toLocaleString(ru ? "ru-RU" : "en-US") + ")";
}
/** `marked`: the nodes of the open report assembly, written with ✓ before the name (05-app.md, г); exports draw no marks. */
export function applyGraphLabels(cy: Core, views: CaseNodeViews | undefined, options: GraphLabelOptions, usdLabels: ReadonlyMap<string, string>,
  marked?: ReadonlySet<string>) {
  // The network is written on the nodes only when the graph mixes networks; with one network it would repeat itself on every node.
  const networks = options.networks !== false && new Set(cy.nodes().map(node => node.data("network")).filter(Boolean)).size > 1;
  cy.batch(() => {
    // Desk boxes, closed groups and date headers keep the label they were drawn with.
    cy.nodes().filter(node => !node.hasClass("case-annotation") && !node.data("desk")).forEach(node => {
      const view = views?.[node.id()];
      const label = (view?.label?.trim() || node.data("sourceLabel")) as string;
      const scoreLabel = node.data("scoreLabel") as string | undefined;
      const address: string | undefined = node.data("address");
      // The desk: two lines at most, the name (or the full address), then the score. The report keeps its role line between them.
      const name = options.names === "hidden" ? "" : options.names === "full" && address ? address : label;
      const icon = options.categoryIcons !== false && node.data(networks ? "categoryNetworkIcon" : "categoryIcon");
      const canvasLabel = [marked?.has(node.id()) ? "✓ " + name : name, node.data("flowRole"), options.scores && scoreLabel].filter(Boolean).join("\n");
      node.data({ label, canvasLabel, icon: icon || "", labelWidth: Math.max(40, name.length * 7) });
      node.toggleClass("graph-category-icon", Boolean(icon));
      node.toggleClass("graph-network-badge", networks && Boolean(node.data("network")));
      if (!views) return;
      if (view?.pinned) node.lock();
      else if (node.locked()) node.unlock();
      node.toggleClass("graph-pinned", Boolean(view?.pinned));
      node.toggleClass("graph-note", Boolean(view?.note?.trim()));
    });
    cy.edges('[kind = "transfer"]').forEach(edge => {
      const amountLabel = edge.data("amountLabel") ?? "";
      const show = options.amounts === "show" || (options.amounts !== "hide" && Boolean(edge.data("defaultLabel")));
      const label = show ? (options.currency === "usd" ? usdLabels.get(edge.id()) ?? "" : amountLabel) : "";
      edge.data("label", label);
    });
  });
}
/** Семейство шрифта интерфейса для холста и выгрузок: next/font прячет имя Inter за переменной --font-sans; FONT.sans — запасное имя. */
export function canvasFontFamily(element: Element | null | undefined) {
  const family = element ? getComputedStyle(element).getPropertyValue("--font-sans").trim() : "";
  return [family, FONT.sans, "sans-serif"].filter(Boolean).join(", ");
}
export const annotationNodeId = (id: string) => `annotation:${id}`;
export function graphViewSettings(source?: CaseGraphView | null, revision = 0, initialFocus = false) {
  const camera = initialFocus ? undefined : source ?? undefined;
  return { source, revision, camera, flowPreview: source ? source.flowPreview : true, labels: source?.labels ?? defaultGraphLabels, direction: camera?.direction ?? "all", riskOnly: camera?.riskOnly ?? false,
    lastHidden: [] as string[], hiddenConnections: new Set(source?.hiddenConnections), individualTransfers: Boolean(camera?.individualTransfers), transferFilter: activeViewFilter(camera), revealed: new Set(camera?.revealed) };
}
export function syncAnnotations(cy: Core, items: CaseAnnotation[], editable: boolean, ru: boolean) {
  const ids = new Set(items.map(item => annotationNodeId(item.id)));
  const ruler = items.length ? document.createElement("canvas").getContext("2d") : null;
  if (ruler) ruler.font = "500 15px " + canvasFontFamily(cy.container());
  const width = cy.width() < 510 ? 154 : 210;
  cy.batch(() => {
    cy.nodes(".case-annotation").filter(node => !ids.has(node.id())).remove();
    cy.edges(".case-hypothesis").remove();
    for (const { id, text, x, y, hypothesis } of items) {
      const key = annotationNodeId(id);
      if (hypothesis) {
        const source = "a:" + hypothesis.from;
        const target = "a:" + hypothesis.to;
        if (cy.getElementById(source).nonempty() && cy.getElementById(target).nonempty()) {
          cy.add({ group: "edges", classes: "case-hypothesis", data: { id: "hypothesis:" + id,
            annotationId: id, source, target, w: 2, label: ru ? "Гипотеза" : "Hypothesis" } });
        }
      }
      const current = cy.getElementById(key);
      const node = current.empty() ? cy.add({ group: "nodes", classes: "case-annotation",
        data: { id: key, annotationId: id }, position: { x, y } }) : current;
      if (node.data("annotationText") !== text || node.data("wrapWidth") !== width) {
        const lines = ruler ? text.split("\n").flatMap(line => line.trim() ? wrapGraphText(ruler, line, width) : [""]) : [text];
        const cardWidth = ruler ? Math.max(48, ...lines.map(line => ruler.measureText(line).width)) + 20 : width + 20;
        // 15 px text at line height 1.3, and room above and below so the first line is not clipped.
        node.data({ annotationText: text, wrapWidth: width, label: lines.join("\n"),
          cardWidth, cardHeight: Math.ceil(lines.length * 19.5) + 18 });
      }
      if (!node.grabbed()) node.position({ x, y });
      if (editable) node.grabify();
      else node.ungrabify();
    }
  });
}
