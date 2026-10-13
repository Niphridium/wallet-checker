import type { EntityLink, RiskReport } from "@/lib/risk/types";

/**
 * Карта связей отчёта: проверяемый адрес → контрагенты, адрес → владелец → его связи и кошельки.
 * Чистая функция без сети и без языка: подписи связей переводит интерфейс.
 * Раскладка детерминированная — одна и та же на сайте (Cytoscape, preset) и в PDF (SVG).
 */

export type NodeType = "address" | "wallet" | "entity";
export type NodeRisk = "high" | "medium" | "low" | "none";

export interface GraphNode {
  id: string;
  type: NodeType;
  label: string;
  /** Полный адрес кошелька — для ссылки на проверку */
  address?: string;
  /** Схема entity: Person, Company… */
  schema?: string;
  risk: NodeRisk;
  x: number;
  y: number;
}

export type EdgeKind = "transfer" | "owner" | "wallet" | EntityLink["kind"];

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  direction?: "out" | "in";
  /** Объём USDT для переводов — толщина ребра */
  volume?: number;
}

export interface ReportGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  width: number;
  height: number;
}

export const GRAPH_LIMITS = { counterparties: 8, links: 8, wallets: 4 };

export const shortAddr = (a: string) => `${a.slice(0, 5)}…${a.slice(-5)}`;
const clip = (s: string, n = 26) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Точки на дуге окружности: from/to — углы в градусах (0 = вправо, по часовой). */
function arc(cx: number, cy: number, r: number, n: number, from: number, to: number) {
  if (n === 0) return [];
  const step = n === 1 ? 0 : (to - from) / (n - 1);
  const start = n === 1 ? (from + to) / 2 : from;
  return Array.from({ length: n }, (_, i) => {
    const a = ((start + step * i) * Math.PI) / 180;
    return { x: Math.round(cx + r * Math.cos(a)), y: Math.round(cy + r * Math.sin(a)) };
  });
}

export function buildGraph(report: RiskReport): ReportGraph {
  const W = 1000;
  const H = 620;
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  const entity = report.entity;

  const center = entity ? { x: 300, y: H / 2 } : { x: W / 2, y: H / 2 };
  const rootId = `a:${report.address}`;
  nodes.push({
    id: rootId,
    type: "address",
    label: report.flags.find((f) => f.code === "SERVICE_MATCH")?.params.name || shortAddr(report.address),
    address: report.address,
    risk: report.verdict === "insufficient" ? "none" : report.level,
    ...center,
  });
  seen.add(report.address);

  /* контрагенты: слева от адреса, если есть владелец, иначе по кругу */
  const cps = report.counterparties.filter((c) => !seen.has(c.address)).slice(0, GRAPH_LIMITS.counterparties);
  const cpPos = entity ? arc(center.x, center.y, 215, cps.length, 105, 255) : arc(center.x, center.y, 235, cps.length, -90, 270 - 360 / Math.max(cps.length, 1));
  cps.forEach((c, i) => {
    const id = `a:${c.address}`;
    seen.add(c.address);
    const risky = c.flags.includes("OFAC_SDN") || c.flags.includes("USDT_FROZEN");
    nodes.push({ id, type: "wallet", label: c.serviceLabels?.join("; ") || shortAddr(c.address), address: c.address, risk: risky ? "high" : "none", ...cpPos[i] });
    edges.push({ id: `t:${c.address}`, source: rootId, target: id, kind: "transfer", volume: report.chain === "bitcoin" ? (c.btcIn ?? 0) + (c.btcOut ?? 0) : c.inUsdt + c.outUsdt });
  });

  /* владелец справа: его кошельки — дугой сверху, связанные лица и организации — столбцом справа */
  if (entity) {
    const ex = 600;
    const ey = H / 2;
    const eid = `e:${entity.id}`;
    const sanctioned = entity.topics.some((t) => t.startsWith("sanction"));
    nodes.push({ id: eid, type: "entity", label: clip(entity.name), schema: entity.schema, risk: sanctioned ? "high" : "medium", x: ex, y: ey });
    edges.push({ id: `o:${entity.id}`, source: rootId, target: eid, kind: "owner" });

    // контрагент, который сам оказался кошельком того же владельца, — соединяем с владельцем
    for (const w of entity.wallets) {
      if (w.address !== report.address && seen.has(w.address)) {
        edges.push({ id: `w:${w.address}`, source: eid, target: `a:${w.address}`, kind: "wallet" });
      }
    }

    const wallets = entity.wallets.filter((w) => !seen.has(w.address)).slice(0, GRAPH_LIMITS.wallets);
    const wPos = arc(ex, ey, 215, wallets.length, -145, -35);
    wallets.forEach((w, i) => {
      const id = `a:${w.address}`;
      seen.add(w.address);
      nodes.push({ id, type: "wallet", label: shortAddr(w.address), address: w.address, risk: sanctioned ? "high" : "none", ...wPos[i] });
      edges.push({ id: `w:${w.address}`, source: eid, target: id, kind: "wallet" });
    });

    const links = entity.links.filter((l) => !seen.has(`e:${l.entity.id}`)).slice(0, GRAPH_LIMITS.links);
    const top = wallets.length ? 170 : 70;
    const bottom = H - 50;
    const step = links.length > 1 ? Math.min(70, (bottom - top) / (links.length - 1)) : 0;
    const startY = links.length > 1 ? (top + bottom) / 2 - (step * (links.length - 1)) / 2 : (top + bottom) / 2;
    links.forEach((l, j) => {
      const id = `e:${l.entity.id}`;
      seen.add(id);
      nodes.push({ id, type: "entity", label: clip(l.entity.name), schema: l.entity.schema, risk: "none", x: 870, y: Math.round(startY + step * j) });
      edges.push({ id: `l:${l.entity.id}:${l.kind}:${l.direction}`, source: eid, target: id, kind: l.kind, direction: l.direction });
    });
  }

  return { nodes, edges, width: W, height: H };
}
