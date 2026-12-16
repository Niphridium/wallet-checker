import { useEffect, useId, useRef, type PointerEvent } from "react";
import type { Core } from "cytoscape";
import { X } from "lucide-react";
import { fitMinimap, minimapGraphPoint, minimapPoint, minimapViewport, type MinimapProjection } from "@/lib/risk/graph-minimap";
import { Button } from "@/components/ui/Button";

const width = 180;
const height = 112;
const keys: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: 1, y: 0 }, ArrowRight: { x: -1, y: 0 }, ArrowUp: { x: 0, y: 1 }, ArrowDown: { x: 0, y: -1 },
};

function drawOverview(context: CanvasRenderingContext2D, core: Core, projection: MinimapProjection, palette: CSSStyleDeclaration) {
  const color = (name: string) => palette.getPropertyValue(name).trim();
  context.clearRect(0, 0, width, height);
  for (const highlight of [false, true]) {
    context.globalAlpha = highlight ? 1 : 0.5;
    context.strokeStyle = color(highlight ? "--warn" : "--ink-soft");
    context.lineWidth = highlight ? 1.55 : 0.8;
    context.beginPath();
    for (const edge of core.edges()) {
      if (edge.hasClass("graph-path") !== highlight) continue;
      const start = minimapPoint(projection, edge.source().position());
      const end = minimapPoint(projection, edge.target().position());
      context.moveTo(start.x, start.y);
      context.lineTo(end.x, end.y);
    }
    context.stroke();
  }
  context.globalAlpha = 1;
  for (const node of core.nodes()) {
    const { x, y } = minimapPoint(projection, node.position());
    if (node.hasClass("case-annotation")) {
      context.fillStyle = color("--warn");
      context.fillRect(x - 3, y - 2, 6, 4);
      continue;
    }
    const anchor = node.data("type") === "address";
    context.fillStyle = color(node.data("risk") === "high" ? "--danger" : anchor ? "--brand" : "--ink-soft");
    context.beginPath();
    context.arc(x, y, anchor ? 2.8 : 1.8, 0, 2 * Math.PI);
    context.fill();
  }
}

type MapPoint = { x: number; y: number };
type Drag = { id: number; start: MapPoint; offset: MapPoint; moved: boolean };

export function GraphMinimap({ core, id, ru, onClose }: { core: Core; id: string; ru: boolean; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const windowFrame = useRef<HTMLDivElement>(null);
  const projection = useRef<MinimapProjection | null>(null);
  const drag = useRef<Drag | null>(null);
  const help = useId();

  useEffect(() => {
    const map = canvas.current;
    const frame = windowFrame.current;
    const context = map?.getContext("2d");
    if (!map || !frame || !context || core.destroyed()) return;
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    map.width = width * ratio;
    map.height = height * ratio;
    context.scale(ratio, ratio);
    const palette = getComputedStyle(map);
    let request: number | undefined;
    let refreshGraph = true;

    function paint() {
      request = undefined;
      if (core.destroyed() || !frame || !context) return;
      if (refreshGraph) {
        refreshGraph = false;
        const bounds = core.elements().boundingBox({ includeLabels: false, includeOverlays: false });
        projection.current = fitMinimap(bounds, width, height, 10);
        drawOverview(context, core, projection.current, palette);
      }
      const view = projection.current && minimapViewport(projection.current, core.extent());
      if (!view) return;
      const left = Math.max(0, view.x);
      const top = Math.max(0, view.y);
      const right = Math.min(width, view.x + view.width);
      const bottom = Math.min(height, view.y + view.height);
      frame.hidden = right <= left || bottom <= top;
      frame.style.left = `${left / width * 100}%`;
      frame.style.top = `${top / height * 100}%`;
      frame.style.width = `${Math.max(0, right - left) / width * 100}%`;
      frame.style.height = `${Math.max(0, bottom - top) / height * 100}%`;
    }

    function schedule() {
      request ??= requestAnimationFrame(paint);
    }
    function scheduleGraph() { refreshGraph = true; schedule(); }

    core.on("viewport resize", schedule);
    core.on("add remove position data class", scheduleGraph);
    paint();
    return () => {
      core.off("viewport resize", schedule);
      core.off("add remove position data class", scheduleGraph);
      if (request !== undefined) cancelAnimationFrame(request);
    };
  }, [core]);

  function pointerPoint(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * width / rect.width, y: (event.clientY - rect.top) * height / rect.height };
  }

  function center(point: MapPoint) {
    if (!projection.current || core.destroyed()) return;
    const target = minimapGraphPoint(projection.current, {
      x: Math.max(0, Math.min(width, point.x)), y: Math.max(0, Math.min(height, point.y)),
    });
    core.pan({ x: core.width() / 2 - target.x * core.zoom(), y: core.height() / 2 - target.y * core.zoom() });
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary || !projection.current || core.destroyed()) return;
    const point = pointerPoint(event);
    const view = minimapViewport(projection.current, core.extent());
    const inside = point.x >= view.x && point.x <= view.x + view.width && point.y >= view.y && point.y <= view.y + view.height;
    const offset = inside ? { x: view.x + view.width / 2 - point.x, y: view.y + view.height / 2 - point.y } : { x: 0, y: 0 };
    drag.current = { id: event.pointerId, start: point, offset, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    const point = pointerPoint(event);
    if (!current.moved && Math.hypot(point.x - current.start.x, point.y - current.start.y) < 3) return;
    current.moved = true;
    center({ x: point.x + current.offset.x, y: point.y + current.offset.y });
  }

  return <aside id={id} className="absolute right-2 bottom-2 z-[2] w-36 overflow-hidden rounded-md border border-rule bg-paper shadow-pop sm:right-3 sm:bottom-3 sm:w-48"
    aria-label={ru ? "Обзор графа" : "Graph overview"}>
    <div className="flex items-center justify-between gap-1 border-b border-rule pl-3 text-xs font-medium">
      <span>{ru ? "Мини-карта" : "Minimap"}</span>
      <Button variant="quiet" size="sm" onClick={onClose} aria-label={ru ? "Закрыть мини-карту" : "Close minimap"}
        title={ru ? "Закрыть мини-карту" : "Close minimap"} className="size-11 shrink-0"><X aria-hidden className="size-4 shrink-0" /></Button>
    </div>
    <div role="region" tabIndex={0} aria-label={ru ? "Навигация по графу" : "Graph navigation"} aria-describedby={help}
      className="relative aspect-[180/112] w-full touch-none overflow-hidden bg-surface-2 focus-visible:-outline-offset-2 hover:cursor-crosshair active:cursor-grabbing"
      onPointerDown={startDrag} onPointerMove={moveDrag} onPointerCancel={() => { drag.current = null; }}
      onLostPointerCapture={() => { drag.current = null; }} onPointerUp={event => {
        if (drag.current?.id === event.pointerId && !drag.current.moved) center(pointerPoint(event));
        drag.current = null;
      }} onKeyDown={event => {
        const direction = keys[event.key];
        if (!direction || event.altKey || event.ctrlKey || event.metaKey || core.destroyed()) return;
        event.preventDefault();
        const step = event.shiftKey ? 0.65 : 0.25;
        core.panBy({ x: direction.x * core.width() * step, y: direction.y * core.height() * step });
      }}>
      <canvas ref={canvas} aria-hidden className="block h-full w-full" />
      <div ref={windowFrame} data-minimap-viewport aria-hidden
        className="pointer-events-none absolute rounded-[2px] border border-brand bg-brand/10" />
    </div>
    <p id={help} className="px-2 py-1 text-xs leading-tight text-ink-soft">
      {ru ? "Нажмите, перетащите или используйте стрелки" : "Tap, drag, or use arrow keys"}
    </p>
  </aside>;
}
