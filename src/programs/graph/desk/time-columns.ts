import { chooseRows, COLUMN_LAYOUT, type FlowNode, type Point } from "@/lib/risk/graph-columns";
import { bandPoints } from "./bands";
import type { Lang } from "@/lib/i18n";

/*
 * «По времени» on the investigation desk (wave G1): the column of a node is the time of its first transfer on the canvas,
 * left to right. A node whose transfers carry no date goes to the last column, «без даты». Days fold into months, and
 * months into years, when there would be more than 12 columns. Each group of the desk gets its own band (bands.ts), so its box
 * spans its columns without covering anybody else. A pure function: nodes and edges in, columns and points out.
 */
export const UNDATED = "undated";
export const TIME_COLUMN_LIMIT = 12;
type Unit = "day" | "month" | "year";
export type TimeColumn = { key: string; unit: Unit | typeof UNDATED; start?: number; members: string[] };
export type TimeHeader = { key: string; x: number; y: number };
type TimedEdge = { source: string; target: string; kind: string; transactions?: readonly { timestamp?: number }[] };

function periodStart(time: number, unit: Unit) {
  const date = new Date(time);
  return unit === "day" ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
    : unit === "month" ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) : Date.UTC(date.getUTCFullYear(), 0, 1);
}

/** The earliest dated transfer of each node among the transfers drawn between nodes of the canvas. */
export function firstTransferTimes(nodes: readonly FlowNode[], edges: readonly TimedEdge[]) {
  const ids = new Set(nodes.map(node => node.id));
  const first = new Map<string, number>();
  for (const edge of edges) {
    if (edge.kind !== "transfer" || !ids.has(edge.source) || !ids.has(edge.target)) continue;
    const time = (edge.transactions ?? []).reduce((earliest, tx) =>
      tx.timestamp !== undefined && Number.isFinite(tx.timestamp) && tx.timestamp > 0 ? Math.min(earliest, tx.timestamp) : earliest, Infinity);
    if (time === Infinity) continue;
    for (const id of [edge.source, edge.target]) if (!(first.get(id)! <= time)) first.set(id, time);
  }
  return first;
}

/** `bandOf` numbers the band of a node: 0 for ungrouped nodes, then one band per group, top to bottom. */
export function timeColumns(nodes: readonly FlowNode[], edges: readonly TimedEdge[], rootId?: string, origin: Point = { x: 0, y: 0 },
  bandOf: (id: string) => number = () => 0) {
  const first = firstTransferTimes(nodes, edges);
  const times = [...first.values()];
  const unit = (["day", "month", "year"] as const).find(candidate =>
    new Set(times.map(time => periodStart(time, candidate))).size <= TIME_COLUMN_LIMIT) ?? "year";
  const dated = new Map<number, string[]>();
  const undated: string[] = [];
  for (const node of nodes) {
    const time = first.get(node.id);
    if (time === undefined) undated.push(node.id);
    else {
      const start = periodStart(time, unit);
      dated.set(start, [...dated.get(start) ?? [], node.id]);
    }
  }
  const byTime = (a: string, b: string) => first.get(a)! - first.get(b)! || a.localeCompare(b);
  const columns: TimeColumn[] = [...dated].sort(([a], [b]) => a - b)
    .map(([start, members]) => ({ key: `${unit}:${start}`, unit, start, members: members.sort(byTime) }));
  if (undated.length) columns.push({ key: UNDATED, unit: UNDATED, members: undated.sort((a, b) => a.localeCompare(b)) });

  const rows = chooseRows(columns.map((column, depth) => ({ side: 1 as const, depth, n: column.members.length })));
  const headers: TimeHeader[] = [];
  const left: number[] = [];
  let x = 0;
  for (const column of columns) {
    // A column is as wide as its longest band needs.
    const counts = new Map<number, number>();
    for (const id of column.members) counts.set(bandOf(id), (counts.get(bandOf(id)) ?? 0) + 1);
    const subs = Math.max(1, ...[...counts.values()].map(count => Math.ceil(count / rows)));
    left.push(x);
    headers.push({ key: column.key, x: x + (subs - 1) * COLUMN_LAYOUT.sub / 2, y: 0 });
    x += COLUMN_LAYOUT.column + (subs - 1) * COLUMN_LAYOUT.sub;
  }
  const positions = new Map([...bandPoints(columns.map(column => column.members), left, bandOf, COLUMN_LAYOUT.row, rows)]
    .map(([id, point]) => [id, { x: point.along, y: point.across }]));
  // The root keeps its place on the canvas, so arranging does not move the view away from it.
  const anchor = (rootId && positions.get(rootId)) || { x: 0, y: 0 };
  const ceiling = Math.min(0, ...[...positions.values()].map(point => point.y)) - COLUMN_LAYOUT.row;
  for (const [id, point] of positions) positions.set(id, { x: point.x - anchor.x + origin.x, y: point.y - anchor.y + origin.y });
  for (const header of headers) Object.assign(header, { x: header.x - anchor.x + origin.x, y: ceiling - anchor.y + origin.y });
  return { columns, positions, headers };
}

const formats = new Map<string, Intl.DateTimeFormat>();
/** The caption of a column: its day, month or year in UTC, or «без даты». */
export function timeColumnLabel(column: Pick<TimeColumn, "unit" | "start">, lang: Lang) {
  if (column.unit === UNDATED || column.start === undefined) return lang === "ru" ? "без даты" : "no date";
  const key = lang + column.unit;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(lang === "ru" ? "ru-RU" : "en-US", { timeZone: "UTC", year: "numeric",
      ...(column.unit !== "year" && { month: column.unit === "day" ? "short" : "long" }), ...(column.unit === "day" && { day: "numeric" }) });
    formats.set(key, format);
  }
  return format.format(column.start) + " UTC";
}
