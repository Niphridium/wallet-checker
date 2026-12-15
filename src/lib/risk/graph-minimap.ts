type Point = { x: number; y: number };
type Bounds = { x1: number; y1: number; x2: number; y2: number };
export type MinimapProjection = { scale: number; offset: Point };

export function fitMinimap(bounds: Bounds, width: number, height: number, padding: number): MinimapProjection {
  const graphWidth = Math.max(1, bounds.x2 - bounds.x1);
  const graphHeight = Math.max(1, bounds.y2 - bounds.y1);
  const scale = Math.min((width - 2 * padding) / graphWidth, (height - 2 * padding) / graphHeight);
  return {
    scale,
    offset: { x: (width - (bounds.x1 + bounds.x2) * scale) / 2, y: (height - (bounds.y1 + bounds.y2) * scale) / 2 },
  };
}

export function minimapPoint({ scale, offset }: MinimapProjection, { x, y }: Point): Point {
  return { x: x * scale + offset.x, y: y * scale + offset.y };
}

export function minimapGraphPoint({ scale, offset }: MinimapProjection, { x, y }: Point): Point {
  return { x: (x - offset.x) / scale, y: (y - offset.y) / scale };
}

export function minimapViewport(projection: MinimapProjection, bounds: Bounds) {
  const start = minimapPoint(projection, { x: bounds.x1, y: bounds.y1 });
  const end = minimapPoint(projection, { x: bounds.x2, y: bounds.y2 });
  return { x: start.x, y: start.y, width: end.x - start.x, height: end.y - start.y };
}
