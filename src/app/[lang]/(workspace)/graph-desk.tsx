"use client";

import type { ReactNode } from "react";
import { GraphDeskCanvas, type GraphCanvasProps } from "@/components/RelationGraph";
import { DeskCanvas } from "@/programs/graph/desk/GraphDesk";

const deskCanvas = (props: GraphCanvasProps) => <DeskCanvas {...props} />;

/**
 * The workspace frame puts the investigation desk (programs/graph) on the case screen (Relay): the case screen draws the
 * canvas it finds here, so the case screen, the report canvas and the desk never import one another (A0 layers).
 */
export function GraphDeskFrame({ children }: { children: ReactNode }) {
  return <GraphDeskCanvas value={deskCanvas}>{children}</GraphDeskCanvas>;
}
