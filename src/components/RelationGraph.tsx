"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Core } from "cytoscape";
import { getDict, href, type Lang } from "@/lib/i18n";
import type { GraphEdge, ReportGraph } from "@/lib/risk/graph";

/**
 * Интерактивная карта связей. Раскладка приходит готовой с сервера (buildGraph),
 * поэтому сайт и PDF показывают одну и ту же картину. Cytoscape грузится только в браузере.
 */
export function RelationGraph({ graph, lang }: { graph: ReportGraph; lang: Lang }) {
  const d = getDict(lang);
  const box = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const [ready, setReady] = useState(false);
  const router = useRouter();

  useEffect(() => {
    let cy: Core | null = null;
    let cancelled = false;

    const edgeLabel = (e: GraphEdge) => {
      if (e.kind === "transfer") return "";
      if (e.kind === "owner") return d.graph.owner;
      if (e.kind === "wallet") return "";
      return d.entity.link[e.kind][e.direction ?? "out"];
    };

    import("cytoscape").then(({ default: cytoscape }) => {
      if (cancelled || !box.current) return;
      const css = getComputedStyle(document.documentElement);
      const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
      const C = {
        ink: v("--ink", "#fff"),
        soft: v("--ink-soft", "#a9b3c4"),
        surface: v("--surface-2", "#182640"),
        brand: v("--brand", "#8fe3a2"),
        danger: v("--danger", "#ff7a6b"),
        warn: v("--warn", "#f0b354"),
        safe: v("--safe", "#5fd39a"),
        paper: v("--paper", "#0b1424"),
      };
      const riskColor = { high: C.danger, medium: C.warn, low: C.safe, none: C.surface };
      const maxVol = Math.max(1, ...graph.edges.map((e) => e.volume ?? 0));

      cy = cytoscape({
        container: box.current,
        elements: [
          ...graph.nodes.map((n) => ({
            data: { id: n.id, label: n.label, type: n.type, address: n.address, color: riskColor[n.risk], risk: n.risk },
            position: { x: n.x, y: n.y },
          })),
          ...graph.edges.map((e) => ({
            data: {
              id: e.id,
              source: e.source,
              target: e.target,
              kind: e.kind,
              label: edgeLabel(e),
              w: e.volume ? 1.5 + 5 * Math.sqrt(e.volume / maxVol) : 1.5,
            },
          })),
        ],
        layout: { name: "preset" },
        minZoom: 0.3,
        maxZoom: 2.5,
        wheelSensitivity: 0.25,
        style: [
          {
            selector: "node",
            style: {
              "background-color": "data(color)",
              "border-width": 2,
              "border-color": C.soft,
              label: "data(label)",
              color: C.ink,
              "font-family": "var(--font-mono), monospace",
              "font-size": 11,
              "text-valign": "bottom",
              "text-margin-y": 6,
              "text-outline-color": C.paper,
              "text-outline-width": 3,
              width: 24,
              height: 24,
            },
          },
          { selector: 'node[type = "address"]', style: { width: 46, height: 46, "border-width": 4, "border-color": C.ink, "font-size": 13, "font-weight": 600 } },
          { selector: 'node[type = "wallet"][risk = "high"]', style: { "border-color": C.danger } },
          {
            selector: 'node[type = "entity"]',
            style: {
              shape: "round-rectangle",
              width: "label",
              height: 30,
              padding: "10px",
              "text-valign": "center",
              "text-margin-y": 0,
              "font-family": "var(--font-sans), sans-serif",
              "font-size": 12,
              "font-weight": 600,
              "background-color": C.surface,
              "border-color": C.brand,
              "text-outline-width": 0,
            } as never, // padding есть в Cytoscape, но нет в его типах
          },
          { selector: 'node[type = "entity"][risk = "high"]', style: { "border-color": C.danger, "border-width": 3 } },
          { selector: "node[address]", style: { cursor: "pointer" } as never },
          {
            selector: "edge",
            style: {
              width: "data(w)",
              "line-color": "rgba(255,255,255,0.22)",
              "curve-style": "bezier",
              label: "data(label)",
              "font-size": 10,
              color: C.soft,
              "text-background-color": C.paper,
              "text-background-opacity": 0.9,
              "text-background-padding": "2px",
              "text-rotation": "autorotate",
            },
          },
          { selector: 'edge[kind = "owner"]', style: { "line-color": C.danger, width: 2.5, "line-style": "dashed", color: C.ink } },
          { selector: 'edge[kind = "wallet"]', style: { "line-color": "rgba(255,122,107,0.55)", width: 1.5, "line-style": "dotted" } },
          { selector: 'edge[kind != "transfer"][kind != "owner"][kind != "wallet"]', style: { "target-arrow-shape": "triangle", "target-arrow-color": "rgba(255,255,255,0.35)", "arrow-scale": 0.8 } },
          { selector: "node:selected", style: { "overlay-color": C.brand, "overlay-opacity": 0.15 } },
        ],
      });

      cy.on("tap", "node", (evt) => {
        const node = evt.target;
        const address = node.data("address") as string | undefined;
        if (address && node.data("type") !== "address") {
          router.push(href(`/report/${address}`, lang));
        } else if (node.data("type") === "entity") {
          const id = String(node.id()).slice(2);
          window.open(`https://www.opensanctions.org/entities/${encodeURIComponent(id)}/`, "_blank", "noopener");
        }
      });
      cy.fit(undefined, 30);
      cyRef.current = cy;
      setReady(true);
    });

    return () => {
      cancelled = true;
      cy?.destroy();
      cyRef.current = null;
    };
  }, [graph, lang, d, router]);

  return (
    <div>
      <div className="glass relative overflow-hidden rounded-2xl">
        <div ref={box} className="h-[420px] w-full sm:h-[480px]" role="img" aria-label={d.graph.title} />
        {!ready && <p className="absolute inset-0 flex items-center justify-center text-sm text-ink-soft">{d.graph.loading}</p>}
        <button
          type="button"
          onClick={() => cyRef.current?.fit(undefined, 30)}
          className="absolute top-3 right-3 rounded-md border border-rule bg-paper/70 px-2.5 py-1 text-xs text-ink-soft hover:text-ink"
        >
          {d.graph.reset}
        </button>
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-ink-soft">
        <li className="flex items-center gap-2"><span className="size-3 rounded-full border-2 border-ink bg-danger" aria-hidden />{d.graph.legend.address}</li>
        <li className="flex items-center gap-2"><span className="size-2.5 rounded-full border-2 border-danger bg-danger" aria-hidden />{d.graph.legend.risk}</li>
        <li className="flex items-center gap-2"><span className="size-2.5 rounded-full border-2 border-ink-soft bg-surface-2" aria-hidden />{d.graph.legend.wallet}</li>
        <li className="flex items-center gap-2"><span className="h-3 w-5 rounded border-2 border-brand bg-surface-2" aria-hidden />{d.graph.legend.entity}</li>
        <li className="basis-full sm:ml-auto sm:basis-auto">{d.graph.hint}</li>
      </ul>
    </div>
  );
}
