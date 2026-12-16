import { COLUMN_LAYOUT, type Point } from "@/lib/risk/graph-columns";

/*
 * Group bands on the investigation desk (wave G1). A group is drawn as a box around its nodes, so an automatic layout must not
 * leave anybody else between them: every group gets its own stretch of rows across all columns, below the ungrouped nodes, in
 * the order of the groups. A node keeps its column. `bandOf` gives 0 for ungrouped nodes and 1, 2, … for the groups.
 */
/** Room between bands: a group box reaches past its nodes by their labels and its padding, and has its name above. */
const BAND_GAP = 72;

/**
 * Lines of nodes (`lines[i]` in their order, at `at[i]`) → points. Inside a band each line is centred on the band; a line
 * longer than `rows` continues in sub-columns. `along` is the coordinate of the line, `across` the place in it.
 */
export function bandPoints(lines: readonly (readonly string[])[], at: readonly number[], bandOf: (id: string) => number, step: number, rows = Infinity) {
  const bands = [...new Set(lines.flat().map(bandOf))].sort((a, b) => a - b);
  const cells = lines.map(line => bands.map(band => line.filter(id => bandOf(id) === band)));
  const points = new Map<string, { along: number; across: number }>();
  let top = 0;
  for (const band of bands.keys()) {
    const height = Math.max(1, ...cells.map(line => Math.min(rows, line[band].length)));
    const middle = top + (height - 1) / 2 * step;
    cells.forEach((line, index) => line[band].forEach((id, i) => {
      const sub = Math.floor(i / rows);
      const count = Math.min(rows, line[band].length - (sub && sub * rows));
      points.set(id, { along: at[index] + sub * COLUMN_LAYOUT.sub, across: middle + (i % rows - (count - 1) / 2 + (sub % 2 ? 0.5 : 0)) * step });
    }));
    top += height * step + BAND_GAP;
  }
  return points;
}

/**
 * «По шагам» with groups: when a group box would hold a node from outside the group, the columns of the automatic layout stay
 * (rows on a narrow canvas, where the layout is turned) and every group moves to its own band. Otherwise nothing moves.
 * The checked address keeps its place.
 */
export function bandedSteps(points: ReadonlyMap<string, Point>, bandOf: (id: string) => number, anchorId?: string) {
  const ids = [...points.keys()];
  const at = (id: string) => points.get(id)!;
  // A box reaches about this far past the centres of its nodes: their size and labels, and its padding.
  const reach = 90;
  const crowded = [...new Set(ids.map(bandOf))].filter(band => band > 0).some(band => {
    const members = ids.filter(id => bandOf(id) === band);
    const xs = members.map(id => at(id).x), ys = members.map(id => at(id).y);
    return ids.some(id => bandOf(id) !== band && at(id).x > Math.min(...xs) - reach && at(id).x < Math.max(...xs) + reach
      && at(id).y > Math.min(...ys) - reach && at(id).y < Math.max(...ys) + reach);
  });
  if (!crowded) return undefined;
  const anchor = anchorId ? points.get(anchorId) : undefined;
  const distinct = (axis: "x" | "y") => new Set(ids.map(id => Math.round(at(id)[axis]))).size;
  // Turned: most nodes sit above or below the checked address rather than beside it.
  const turned = anchor ? ids.filter(id => Math.abs(at(id).y - anchor.y) > Math.abs(at(id).x - anchor.x)).length * 2 > ids.length - 1
    : distinct("y") < distinct("x");
  const along = turned ? "y" : "x", across = turned ? "x" : "y";
  const lines = new Map<number, string[]>();
  for (const id of ids) {
    const key = Math.round(at(id)[along]);
    lines.set(key, [...lines.get(key) ?? [], id]);
  }
  const ordered = [...lines].sort(([a], [b]) => a - b)
    .map(([key, members]) => ({ key, members: members.sort((a, b) => at(a)[across] - at(b)[across]) }));
  // The distance between neighbours in a line is the layout's own row step.
  const gaps = ordered.flatMap(({ members }) => members.slice(1).map((id, i) => at(id)[across] - at(members[i])[across]))
    .filter(gap => gap > 1).sort((a, b) => a - b);
  const step = gaps.length ? gaps[Math.floor(gaps.length / 2)] : COLUMN_LAYOUT.row;
  const banded = bandPoints(ordered.map(line => line.members), ordered.map(line => line.key), bandOf, step);
  const placed = anchorId ? banded.get(anchorId) : undefined;
  const shift = anchor && placed ? anchor[across] - placed.across : 0;
  return new Map([...banded].map(([id, point]) => [id, turned ? { x: point.across + shift, y: at(id).y } : { x: at(id).x, y: point.across + shift }] as const));
}
