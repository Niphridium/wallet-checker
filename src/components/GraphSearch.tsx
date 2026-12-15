import { useMemo, useRef, useState } from "react";
import { canvasMatchIndex, searchCanvas, type CanvasMatch, type SnapshotCanvasSearch } from "@/lib/cases/canvas-search";
import type { CaseAnnotation } from "@/lib/cases/annotations";
import type { CaseNodeViews } from "@/lib/cases/model";
import { categoryNames } from "@/lib/risk/graph-counterparties";
import type { ReportGraph } from "@/lib/risk/graph";

export function GraphSearch({ graph, visible, annotations, views, ru, select, snapshots }: {
  graph: ReportGraph; visible: ReportGraph; annotations: CaseAnnotation[]; views?: CaseNodeViews; ru: boolean;
  snapshots?: SnapshotCanvasSearch;
  select: (match: CanvasMatch, outside: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(12);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const searching = open && Boolean(query.trim());
  const read = snapshots?.read;
  const searchGraph = useMemo(() => searching && read ? read() : graph, [searching, read, graph]);
  const matches = useMemo(() => searching ? searchCanvas(searchGraph, views, annotations, query) : [],
    [searching, searchGraph, views, annotations, query]);
  const onCanvas = useMemo(() => canvasMatchIndex(visible), [visible]);
  const inGraph = useMemo(() => canvasMatchIndex(graph), [graph]);
  const label = ru ? "Поиск по графу" : "Search graph";
  const names = ru ? { address: "Адрес", entity: "Организация или лицо", transaction: "Перевод", annotation: "Аннотация" }
    : { address: "Address", entity: "Entity", transaction: "Transfer", annotation: "Annotation" };
  const expanded = open && Boolean(query.trim());
  function choose(match: CanvasMatch) {
    const resolved = inGraph(match) ?? snapshots?.reveal(match);
    if (!resolved) return;
    input.current?.focus({ preventScroll: true });
    setOpen(false);
    select(resolved, !onCanvas(match));
  }
  return <div role="search" aria-label={label} data-open-graph-search={expanded} className="relative mb-3 text-sm"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => {
      if (event.key === "Escape" && expanded) {
        event.preventDefault(); event.stopPropagation(); input.current?.focus({ preventScroll: true }); setOpen(false);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const options = [...list.current?.querySelectorAll<HTMLButtonElement>("button") ?? []];
        if (!options.length) return;
        event.preventDefault();
        const index = options.indexOf(event.target as HTMLButtonElement) + (event.key === "ArrowDown" ? 1 : -1);
        if (index < 0) input.current?.focus();
        else options[Math.min(index, options.length - 1)]?.focus();
      }
    }}>
    <label className="flex flex-wrap items-center gap-2 font-medium">{label}
      <input ref={input} type="search" maxLength={240} value={query} placeholder={ru ? "Адрес, категория, метка, хеш или аннотация" : "Address, category, label, hash or annotation"}
        className="min-w-0 flex-1 basis-52 rounded-lg border border-rule bg-paper px-3 py-2 font-normal"
        onClick={() => setOpen(true)} onFocus={() => setOpen(true)}
        onChange={event => { setQuery(event.target.value); setOpen(true); setLimit(12); }}
        onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); if (expanded && matches.length === 1) choose(matches[0]); else if (expanded && matches.length) list.current?.querySelector("button")?.focus(); else setOpen(true); } }} />
    </label>
    {snapshots?.reset && <button type="button" className="mt-1 text-brand underline" onClick={snapshots.reset}>
      {ru ? "Вернуться к исходному графу" : "Return to original graph"}</button>}
    {expanded && <div ref={list} className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-xl border border-rule bg-paper p-2 shadow-lg">
      <p role="status" className="px-2 py-1 text-xs text-ink-soft">{matches.length
        ? (ru ? `Найдено: ${matches.length}` : `Matches: ${matches.length}`)
        : (ru ? "Совпадений не найдено." : "No matches found.")}</p>
      {matches.slice(0, limit).map(match => {
        const outside = !onCanvas(match);
        const savedOnly = outside && !inGraph(match);
        return <button type="button" key={JSON.stringify([match.id, match.txId])} onClick={() => choose(match)}
          className="block w-full rounded-lg px-2 py-2 text-left hover:bg-surface-2 focus-visible:bg-surface-2">
          <span className="text-xs text-ink-soft">{names[match.kind]}{savedOnly ? (ru ? " · Из снимка" : " · From snapshot") : outside && (ru ? " · Показать в полном графе" : " · Show in full graph")}</span>
          <span className="block break-all font-medium">{match.title}</span>
          {match.categories && <span className="block text-xs text-brand">{match.categories.map(category => categoryNames[category][ru ? "ru" : "en"]).join(" · ")}</span>}
          {match.detail && <span className="block break-all text-xs text-ink-soft">{match.detail}</span>}
        </button>;
      })}
      {matches.length > limit && <button type="button" className="p-2 text-brand underline" onClick={() => setLimit(limit + 12)}>{ru ? "Показать ещё" : "Show more"}</button>}
    </div>}
  </div>;
}
