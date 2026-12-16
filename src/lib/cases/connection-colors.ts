import { z } from "@/lib/zod";
import type { GraphEdge } from "@/lib/risk/graph";

export const MAX_COLORED_CONNECTIONS = 300;
export const connectionKeySchema = z.string().regex(/^(USDT|TRX|BTC)\|a:[A-Za-z0-9]{1,100}\|a:[A-Za-z0-9]{1,100}$/);
export const connectionColorsSchema = z.record(
  connectionKeySchema,
  z.string().regex(/^#[0-9a-f]{6}$/i).transform(color => color.toLowerCase()),
).refine(colors => Object.keys(colors).length <= MAX_COLORED_CONNECTIONS);
export type ConnectionColors = z.infer<typeof connectionColorsSchema>;

export function connectionColorKey(edge: Pick<GraphEdge, "kind" | "asset" | "source" | "target">) {
  return edge.kind === "transfer" && edge.asset ? [edge.asset, edge.source, edge.target].join("|") : undefined;
}

export function colorsOnGraph(colors: ConnectionColors | undefined, edges: readonly GraphEdge[]) {
  if (!colors) return undefined;
  const present = new Set(edges.map(connectionColorKey));
  const entries = Object.entries(colors).filter(([key]) => present.has(key));
  return entries.length ? Object.fromEntries(entries) : undefined;
}
