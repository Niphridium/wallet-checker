/**
 * Раскладка графа колонками: проверяемый адрес в центре, кто присылал — слева, кому отправлял — справа.
 * Каждый следующий хоп — следующая колонка. Внутри колонки узлы идут по объёму, крупные сверху.
 * Чистая функция: на входе узлы и рёбра графа, на выходе координаты. Сеть и язык не нужны.
 */
export type FlowNode = { id: string; type?: string };
export type FlowEdge = { source: string; target: string; kind: string; volume?: number };
export type Point = { x: number; y: number };

export const COLUMN_LAYOUT = { column: 320, sub: 170, row: 84, minRows: 8, aspect: 1000 / 620 };

/**
 * Сколько строк в подколонке: подбираем так, чтобы вся схема была ближе к пропорциям холста
 * (ширина ≈ aspect × высота). Не меньше minRows — маленькие графы не меняются.
 */
export function chooseRows(blocks: readonly { side: -1 | 1; depth: number; n: number }[], aspect = COLUMN_LAYOUT.aspect): number {
  const largest = Math.max(0, ...blocks.map((b) => b.n));
  if (largest <= COLUMN_LAYOUT.minRows) return COLUMN_LAYOUT.minRows;
  let best = COLUMN_LAYOUT.minRows;
  let bestScore = Infinity;
  for (let rows = COLUMN_LAYOUT.minRows; rows <= largest; rows++) {
    let width = 0;
    for (const side of [-1, 1] as const) {
      let w = 0;
      for (const b of blocks) if (b.side === side) w += COLUMN_LAYOUT.column + (Math.ceil(b.n / rows) - 1) * COLUMN_LAYOUT.sub;
      width += w;
    }
    const score = Math.max(width, rows * COLUMN_LAYOUT.row * aspect);
    if (score < bestScore) { bestScore = score; best = rows; }
  }
  return best;
}

export function columnPositions(nodes: readonly FlowNode[], edges: readonly FlowEdge[], rootId?: string, origin: Point = { x: 0, y: 0 }, aspect = COLUMN_LAYOUT.aspect): Map<string, Point> {
  const out = new Map<string, Point>();
  const ids = new Set(nodes.map((n) => n.id));
  const root = rootId && ids.has(rootId) ? rootId : nodes.find((n) => n.type === "address")?.id ?? nodes[0]?.id;
  if (!root) return out;
  out.set(root, origin);

  // соседи по переводам: кто кому сколько
  const inflow = new Map<string, Map<string, number>>(); // target -> source -> volume
  const outflow = new Map<string, Map<string, number>>(); // source -> target -> volume
  const add = (m: Map<string, Map<string, number>>, a: string, b: string, v: number) => {
    const inner = m.get(a) ?? new Map<string, number>();
    inner.set(b, (inner.get(b) ?? 0) + v);
    m.set(a, inner);
  };
  for (const e of edges) {
    if (!ids.has(e.source) || !ids.has(e.target) || e.source === e.target) continue;
    if (e.kind !== "transfer") continue;
    add(outflow, e.source, e.target, e.volume ?? 0);
    add(inflow, e.target, e.source, e.volume ?? 0);
  }

  // обход в ширину: сторона (-1 слева / +1 справа) и номер хопа
  const side = new Map<string, -1 | 1>();
  const hop = new Map<string, number>([[root, 0]]);
  const weight = new Map<string, number>();
  let frontier = [root];
  for (let depth = 1; frontier.length; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      const s = side.get(id);
      const senders = inflow.get(id) ?? new Map<string, number>();
      const receivers = outflow.get(id) ?? new Map<string, number>();
      for (const [peer, v] of [...receivers, ...senders]) {
        if (hop.has(peer)) continue;
        const both = receivers.has(peer) && senders.has(peer);
        // от центра: получатели вправо, отправители влево; дальше — в ту же сторону, что и родитель
        const dir: -1 | 1 = s ?? (receivers.has(peer) || both ? 1 : -1);
        hop.set(peer, depth);
        side.set(peer, dir);
        weight.set(peer, v + (both ? (senders.get(peer) ?? 0) : 0));
        next.push(peer);
      }
    }
    frontier = next;
  }

  // владельцы, сущности и прочее без переводов — под корнем, отдельной строкой
  const loose = nodes.filter((n) => !hop.has(n.id));
  const columns = new Map<string, string[]>();
  for (const [id, h] of hop) {
    if (id === root) continue;
    const key = `${side.get(id)}:${h}`;
    columns.set(key, [...(columns.get(key) ?? []), id]);
  }
  const blocks = [...columns].map(([key, members]) => {
    const [dir, depth] = key.split(":").map(Number);
    return { side: dir as -1 | 1, depth, n: members.length, members };
  });
  const rows = chooseRows(blocks, aspect);
  // начало каждого хопа по стороне: предыдущий хоп со всеми его подколонками + шаг колонки
  const start = new Map<string, number>();
  for (const side of [-1, 1] as const) {
    let x = 0;
    for (const b of blocks.filter((b) => b.side === side).sort((a, b) => a.depth - b.depth)) {
      x += COLUMN_LAYOUT.column;
      start.set(`${side}:${b.depth}`, x);
      x += (Math.ceil(b.n / rows) - 1) * COLUMN_LAYOUT.sub;
    }
  }
  for (const b of blocks) {
    b.members.sort((a, c) => (weight.get(c) ?? 0) - (weight.get(a) ?? 0) || a.localeCompare(c));
    const base = start.get(`${b.side}:${b.depth}`) ?? b.depth * COLUMN_LAYOUT.column;
    b.members.forEach((id, i) => {
      const sub = Math.floor(i / rows);
      const count = Math.min(rows, b.n - sub * rows);
      const row = i % rows;
      out.set(id, {
        x: origin.x + b.side * (base + sub * COLUMN_LAYOUT.sub),
        // подколонки через одну сдвинуты на полстроки: стрелки проходят между узлами
        y: origin.y + (row - (count - 1) / 2 + (sub % 2 ? 0.5 : 0)) * COLUMN_LAYOUT.row,
      });
    });
  }
  const maxY = Math.max(origin.y, ...[...out.values()].map((p) => p.y));
  loose.forEach((n, i) => out.set(n.id, { x: origin.x + (i - (loose.length - 1) / 2) * 240, y: maxY + COLUMN_LAYOUT.row * 1.6 }));
  return out;
}
