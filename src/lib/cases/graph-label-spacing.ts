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

/** Shares of an arrow from 0.2 to 0.8, the nearest to the best one first. */
const around = (best: number) => Array.from({ length: 13 }, (_, i) => (i + 4) / 20).sort((a, b) => Math.abs(a - best) - Math.abs(b - best));
/** Where an amount stands along its arrow: best at the end far from the checked address, so the amounts do not meet at it. */
const PLACES = { mid: around(0.5), source: around(0.3), target: around(0.7) };

/**
 * Puts each amount on its arrow where it covers no node, name or other amount. `hide`: an amount without a free place is not drawn.
 * Works in graph coordinates, so panning and the PNG and SVG of the graph keep the same places.
 */
export function spaceTransferLabels(cy: Core, hide: boolean) {
  const edges = cy.edges('[kind = "transfer"]').toArray();
  const zoom = cy.zoom();
  const fontSize = hide ? Math.max(13, Math.round(12 / zoom)) : 13;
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
    // The box of an open group is a background: the arrows inside it keep their amounts.
    if (!node.isParent()) occupied.push(node.boundingBox({ includeLabels: false, includeOverlays: false }));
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
    const along = (t: number, axis: "x" | "y") => {
      const u = 1 - t, control = controls[0];
      return control ? u * u * start[axis] + 2 * u * t * control[axis] + t * t * end[axis] : u * start[axis] + t * end[axis];
    };
    const spots = controls.length > 1 ? [mid] : PLACES[(edge.data("labelAt") ?? "mid") as keyof typeof PLACES]
      .map(t => ({ x: along(t, "x"), y: along(t, "y") }));
    const area = Math.floor(mid.x * zoom / 260) + "," + Math.floor(mid.y * zoom / 135);
    const crowdedArea = hide && edges.length > 12 && labelledAreas.has(area) && !edge.selected() && !edge.hasClass("graph-path");
    const free = crowdedArea ? undefined : spots.find(({ x, y }) =>
      !occupied.some(box => overlaps(box, { x1: x - size.w / 2, x2: x + size.w / 2, y1: y - size.h / 2, y2: y + size.h / 2 })));
    const hidden = !free && hide && !edge.selected();
    const spot = free ?? (hidden ? mid : spots[0]);
    if (!hidden) {
      const aside = size.w / 2 + 40 / zoom, above = size.h / 2 + 20 / zoom;
      occupied.push({ x1: spot.x - aside, x2: spot.x + aside, y1: spot.y - above, y2: spot.y + above });
      labelledAreas.add(area);
    }
    const x = spot.x - mid.x, y = spot.y - mid.y;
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
