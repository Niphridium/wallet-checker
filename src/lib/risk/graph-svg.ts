import type { Core, Position } from "cytoscape";
import { FONT, GRAPH, REPORT } from "@/lib/ui/palette";
import { graphNetworkBadges } from "./graph-network-badge";
import { wrapGraphText } from "./graph-png";

const ns = "http://www.w3.org/2000/svg";

function element(parent: Element, tag: string, attributes: Record<string, string | number>, text?: string) {
  const child = document.createElementNS(ns, tag);
  for (const [name, value] of Object.entries(attributes)) child.setAttribute(name, String(value));
  if (text !== undefined) child.textContent = text.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "�");
  parent.appendChild(child);
  return child;
}

type Label = { numericStyle(name: string): number; style(name: string): string; data(name: string): unknown };

/** Draws a node label where Cytoscape puts it: under the node, in its middle, or above it (the box of a group). */
function drawLabel(group: Element, node: Label, ruler: CanvasRenderingContext2D, h: number, halo: string) {
  const font = node.numericStyle("font-size");
  const family = node.style("font-family");
  const weight = node.style("font-weight");
  // Line spacing as on the canvas, never under the 1.2 the export has always used, so report labels keep their place.
  const lineHeight = Math.max(1.2, node.numericStyle("line-height"));
  ruler.font = `${weight} ${font}px ${family}`;
  const lines: string[] = String(node.style("label")).split("\n").flatMap(line =>
    node.data("address") && line ? wrapGraphText(ruler, line, node.numericStyle("text-max-width")) : [line]);
  const valign = node.style("text-valign");
  const margin = node.numericStyle("text-margin-y");
  const start = valign === "bottom" ? h / 2 + margin + font
    : valign === "top" ? -h / 2 + margin - (lines.length - 1) * font * lineHeight - font * .24
      : font * .34 - (lines.length - 1) * font * lineHeight / 2;
  lines.forEach((text, i) => element(group, "text", { x: 0, y: start + i * font * lineHeight, "font-size": font,
    "font-family": family, "font-weight": weight, "text-anchor": "middle", fill: node.style("color"),
    stroke: halo, "stroke-width": node.numericStyle("text-outline-width"), "paint-order": "stroke" }, text));
}

// Cytoscape joins consecutive quadratic curves halfway between their control points.
function edgePath(start: Position, controls: Position[], end: Position) {
  let path = `M ${start.x} ${start.y}`;
  if (!controls.length) return path + ` L ${end.x} ${end.y}`;
  for (const [i, point] of controls.entries()) {
    const next = controls[i + 1];
    const join = next ? { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 } : end;
    path += ` Q ${point.x} ${point.y} ${join.x} ${join.y}`;
  }
  return path;
}

/** The file of a graph is light: the canvas is in the light theme (RelationGraph.downloadImage) while this reads its styles. */
export function renderGraphSvg(cy: Core, brand: string, title: string, details: string[]) {
  const ruler = document.createElement("canvas").getContext("2d");
  if (!ruler) throw new Error("Text measurement unavailable");
  const visible = cy.elements(":visible");
  const box = visible.boundingBox();
  const pad = 32;
  const scale = Math.min(1.5, 2400 / Math.max(1, box.w), 1800 / Math.max(1, box.h));
  const width = Math.max(880, Math.ceil(box.w * scale) + pad * 2);
  const graphHeight = Math.max(220, Math.ceil(box.h * scale) + pad * 2);
  const svg = document.createElementNS(ns, "svg");
  // Файл открывают и вне сайта, поэтому семейство шрифта названо явно, с запасным вариантом.
  const sans = `${FONT.sans}, sans-serif`;
  const halo = GRAPH.report.labelBg;
  svg.setAttribute("role", "img");
  element(svg, "title", {}, title);
  element(svg, "rect", { width: "100%", height: "100%", fill: REPORT.paper });
  let y = 20;
  const heading: [string, number][] = [[brand, 15], [title, 28]];
  for (const line of details.filter(Boolean)) heading.push([line, 16]);
  for (const [line, size] of heading) {
    ruler.font = size + "px " + sans;
    for (const part of wrapGraphText(ruler, line, width - 2 * pad)) {
      element(svg, "text", { x: pad, y: y + size, "font-family": sans, "font-size": size, fill: REPORT.ink }, part);
      y += Math.ceil(size * 1.4);
    }
  }
  const height = y + graphHeight;
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const defs = element(svg, "defs", {});
  const grid = element(defs, "pattern", { id: "dots", width: 22, height: 22, patternUnits: "userSpaceOnUse" });
  element(grid, "circle", { cx: 1, cy: 1, r: 1, fill: GRAPH.report.dot });
  element(svg, "rect", { x: 0, y, width, height: graphHeight, fill: GRAPH.report.canvas });
  element(svg, "rect", { x: 0, y, width, height: graphHeight, fill: "url(#dots)" });
  const graph = element(svg, "svg", { x: 0, y, width, height: graphHeight,
    viewBox: `${box.x1 - pad / scale} ${box.y1 - pad / scale} ${Math.max(1, box.w) + 2 * pad / scale} ${Math.max(1, box.h) + 2 * pad / scale}` });
  // Groups of the investigation desk: a box behind their nodes and edges, the name above it. The report graph has none.
  visible.nodes().forEach(node => {
    if (!node.isParent()) return;
    const { x, y } = node.position();
    const group = element(graph, "g", { transform: `translate(${x} ${y})`, opacity: node.style("opacity") });
    const w = node.width() + 2 * node.numericStyle("padding"), h = node.height() + 2 * node.numericStyle("padding");
    element(group, "rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: 10, fill: node.style("background-color"),
      "fill-opacity": node.numericStyle("background-opacity"), stroke: node.style("border-color"), "stroke-width": node.numericStyle("border-width") });
    drawLabel(group, node, ruler, h, halo);
  });
  const markers = new Map<string, string>();
  visible.edges().forEach(edge => {
    const stroke = edge.style("line-color");
    const group = element(graph, "g", { opacity: edge.style("opacity") });
    const line = element(group, "path", { d: edgePath(edge.sourceEndpoint(), edge.controlPoints() ?? [], edge.targetEndpoint()),
      fill: "none", stroke, "stroke-width": edge.numericStyle("width") });
    const lineStyle = edge.style("line-style");
    if (lineStyle !== "solid") line.setAttribute("stroke-dasharray", lineStyle === "dotted" ? "2 4" : "6 4");
    const shape = edge.style("target-arrow-shape");
    if (shape !== "none") {
      const arrowColor = edge.style("target-arrow-color");
      const arrowSize = Math.max(10, 3.2 * Number(edge.numericStyle("width")));
      const markerKey = [shape, arrowColor, arrowSize].join(":");
      let id = markers.get(markerKey);
      if (!id) {
        id = "arrow-" + markers.size;
        markers.set(markerKey, id);
        const marker = element(defs, "marker", { id, viewBox: "0 0 10 8", refX: 10, refY: 4, markerUnits: "userSpaceOnUse", markerWidth: arrowSize, markerHeight: arrowSize * 0.8, orient: "auto" });
        if (shape === "vee") {
          element(marker, "path", { d: "M1 1 L9 4 L1 7", fill: "none", stroke: arrowColor, "stroke-width": 1.5, "stroke-linejoin": "round" });
        } else {
          element(marker, "path", { d: "M0 0 L10 4 L0 8 Z", fill: arrowColor });
        }
      }
      line.setAttribute("marker-end", `url(#${id})`);
    }
    const label = edge.style("label");
    if (label && Number(edge.style("text-opacity") ?? 1) > 0) {
      const mid = edge.midpoint();
      element(group, "text", { x: mid.x + edge.numericStyle("text-margin-x"), y: mid.y + edge.numericStyle("text-margin-y"), "text-anchor": "middle", "font-family": edge.style("font-family"),
        "font-size": edge.numericStyle("font-size"), fill: edge.style("color"), stroke: halo, "stroke-width": 4, "paint-order": "stroke" }, label);
    }
  });
  visible.nodes().forEach(node => {
    if (node.isParent()) return;
    const { x, y } = node.position();
    const group = element(graph, "g", { transform: `translate(${x} ${y})`, opacity: node.style("opacity") });
    const w = node.width() + 2 * node.numericStyle("padding"), h = node.height() + 2 * node.numericStyle("padding");
    const round = node.style("shape") === "round-rectangle";
    // A node colour of the desk is a ring under the node.
    const ring = node.numericStyle("underlay-opacity");
    if (ring > 0) {
      const spread = 2 * node.numericStyle("underlay-padding");
      const fill = { fill: node.style("underlay-color"), ...(ring < 1 && { "fill-opacity": ring }) };
      if (round) element(group, "rect", { x: -(w + spread) / 2, y: -(h + spread) / 2, width: w + spread, height: h + spread, rx: 8 + spread / 2, ...fill });
      else element(group, "ellipse", { cx: 0, cy: 0, rx: (w + spread) / 2, ry: (h + spread) / 2, ...fill });
    }
    // The outer ring with a gap: the checked address, sanctions, the money path.
    const outline = node.numericStyle("outline-width");
    if (outline > 0) {
      const spread = node.numericStyle("border-width") + 2 * node.numericStyle("outline-offset") + outline;
      const line = { fill: "none", stroke: node.style("outline-color"), "stroke-width": outline, ...(node.style("outline-style") === "dashed" && { "stroke-dasharray": "4 2" }) };
      if (round) element(group, "rect", { x: -(w + spread) / 2, y: -(h + spread) / 2, width: w + spread, height: h + spread, rx: 8 + spread / 2, ...line });
      else element(group, "ellipse", { cx: 0, cy: 0, rx: (w + spread) / 2, ry: (h + spread) / 2, ...line });
    }
    const opacity = node.numericStyle("background-opacity");
    const paint = { fill: node.style("background-color"), ...(opacity < 1 && { "fill-opacity": opacity }),
      stroke: node.style("border-color"), "stroke-width": node.numericStyle("border-width") };
    if (round) element(group, "rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: 8, ...paint });
    else element(group, "ellipse", { cx: 0, cy: 0, rx: w / 2, ry: h / 2, ...paint });
    const network: unknown = node.data("network");
    if (node.hasClass("graph-category-icon")) {
      element(group, "image", { href: node.data("icon"), x: -w / 2, y: -h / 2, width: w, height: h });
    } else if (node.hasClass("graph-network-badge") && (network === "tron" || network === "bitcoin")) {
      element(group, "image", { href: graphNetworkBadges[network], x: -w * 0.4, y: -h * 0.175, width: w * 0.8, height: h * 0.35 });
    } else if (node.data("glyph")) {
      element(group, "image", { href: node.data("glyph"), x: -w * 0.3, y: -h * 0.3, width: w * 0.6, height: h * 0.6 });
    }
    drawLabel(group, node, ruler, h, halo);
  });
  return new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml;charset=utf-8" });
}
