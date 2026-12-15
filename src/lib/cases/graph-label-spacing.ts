import type { Core, EdgeSingular } from "cytoscape";

/** Grow only colliding abbreviations until each distinct address can be identified. */
export function uniqueAddressLabels(addresses: string[]) {
  const labels = new Map<string,string>();
  let pending = [...new Set(addresses)];
  for (let width = 5; pending.length; width++) {
    const groups = new Map<string,string[]>();
    for (const address of pending) {
      const label = address.length <= 2 * width ? address : address.slice(0,width) + "…" + address.slice(-width);
      const group = groups.get(label);
      if (group) group.push(address);
      else groups.set(label,[address]);
    }
    pending = [];
    for (const [label,group] of groups) {
      if (group.length === 1) labels.set(group[0],label);
      else pending.push(...group);
    }
  }
  return labels;
}

type Bounds = { x1: number; x2: number; y1: number; y2: number };

function overlaps(a: Bounds, b: Bounds) {
  return a.x1 < b.x2 + 3 && a.x2 > b.x1 - 3 && a.y1 < b.y2 + 3 && a.y2 > b.y1 - 3;
}

/** Work in graph coordinates so panning or exporting the full graph preserves the same labels. */
export function spaceTransferLabels(cy: Core) {
  const edges = cy.edges('[kind = "transfer"]').toArray();
  const zoom = cy.zoom();
  const fontSize = Math.max(13, Math.round(12 / zoom));
  cy.batch(() => {
    for (const edge of edges) {
      if (!edge.hasClass("auto-amount")) {
        edge.data({ autoAmountSize: fontSize, autoAmountX: 0, autoAmountY: 0 });
        edge.addClass("auto-amount");
      } else if (edge.data("autoAmountSize") !== fontSize) {
        edge.data("autoAmountSize", fontSize);
      }
    }
  });
  const occupied: Bounds[] = [];
  for (const node of cy.nodes()) {
    occupied.push(node.boundingBox({ includeLabels: false, includeOverlays: false }));
    const label = node.boundingBox({ includeNodes: false, includeOverlays: false });
    if (label.w && label.h) occupied.push(label);
  }
  function priority(edge: EdgeSingular) {
    if (edge.selected()) return 3;
    if (edge.hasClass("graph-path")) return 2;
    return edge.hasClass("graph-context") ? 0 : 1;
  }
  edges.sort((a, b) => priority(b) - priority(a) || b.data("w") - a.data("w"));
  const labelledAreas = new Set<string>();
  const moves: { edge: EdgeSingular; x: number; y: number; hidden: boolean }[] = [];
  for (const edge of edges) {
    const size = edge.boundingBox({ includeNodes: false, includeEdges: false, includeOverlays: false });
    if (!size.w || !size.h || !edge.data("label")) continue;
    const mid = edge.midpoint();
    const start = edge.sourceEndpoint(), end = edge.targetEndpoint();
    const controls = edge.controlPoints() ?? [];
    const area = Math.floor(mid.x * zoom / 260) + "," + Math.floor(mid.y * zoom / 135);
    const crowdedArea = edges.length > 12 && labelledAreas.has(area) && !edge.selected() && !edge.hasClass("graph-path");
    let x = 0, y = 0, hidden = true;
    // Try the middle of the arrow first, then positions along its actual line or quadratic curve.
    for (const t of controls.length > 1 ? [0.5] : [0.5, 0.35, 0.65, 0.23, 0.77]) {
      if (crowdedArea) break;
      const control = controls[0];
      const position = (axis: "x" | "y") => {
        if (t === 0.5) return mid[axis];
        if (!control) return start[axis] + t * (end[axis] - start[axis]);
        const u = 1 - t;
        return u * u * start[axis] + 2 * u * t * control[axis] + t * t * end[axis];
      };
      const px = position("x"), py = position("y");
      const bounds = { x1: px-size.w/2, x2: px+size.w/2, y1: py-size.h/2, y2: py+size.h/2 };
      if (occupied.some(box => overlaps(box, bounds))) continue;
      x = px - mid.x; y = py - mid.y; hidden = false;
      occupied.push({ x1: bounds.x1 - 40 / zoom, x2: bounds.x2 + 40 / zoom,
        y1: bounds.y1 - 20 / zoom, y2: bounds.y2 + 20 / zoom });
      break;
    }
    if (edge.selected() && hidden) {
      hidden = false;
      occupied.push({ x1: mid.x - size.w/2, x2: mid.x + size.w/2, y1: mid.y - size.h/2, y2: mid.y + size.h/2 });
    }
    if (!hidden) labelledAreas.add(area);
    if (edge.hasClass("crowded-label") !== hidden || edge.data("autoAmountX") !== x || edge.data("autoAmountY") !== y) {
      moves.push({ edge, x, y, hidden });
    }
  }
  cy.batch(() => {
    for (const { edge, x, y, hidden } of moves) {
      edge.toggleClass("crowded-label", hidden);
      if (edge.data("autoAmountX") !== x || edge.data("autoAmountY") !== y) edge.data({ autoAmountX: x, autoAmountY: y });
    }
  });
}
