import { useMemo, useRef, useState } from "react";
import { canvasMatchIndex, searchCanvas, type CanvasMatch, type SnapshotCanvasSearch } from "@/lib/cases/canvas-search";
import type { CaseAnnotation } from "@/lib/cases/annotations";
import type { CaseNodeViews } from "@/lib/cases/model";
import { categoryNames } from "@/lib/risk/graph-counterparties";
import type { ReportGraph } from "@/lib/risk/graph";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";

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
  return <div role="search" aria-label={label} data-open-graph-search={expanded} className="relative text-sm"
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
    <Field label={label}>
      <Input ref={input} type="search" name="graph-search" autoComplete="off" spellCheck={false} maxLength={240} value={query} className="w-full min-w-0"
        placeholder={ru ? "Адрес, метка или хеш" : "Address, label or hash"}
        title={ru ? "Ищет по адресу, метке, категории, хешу перевода и тексту аннотации" : "Searches addresses, labels, categories, transfer hashes and annotation text"}
        onClick={() => setOpen(true)} onFocus={() => setOpen(true)}
        onChange={event => { setQuery(event.target.value); setOpen(true); setLimit(12); }}
        onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); if (expanded && matches.length === 1) choose(matches[0]); else if (expanded && matches.length) list.current?.querySelector("button")?.focus(); else setOpen(true); } }} />
    </Field>
    {snapshots?.reset && <Button variant="quiet" size="sm" className="mt-1" onClick={snapshots.reset}>
      {ru ? "Вернуться к исходному графу" : "Return to original graph"}</Button>}
    {expanded && <div ref={list} className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-md border border-rule bg-surface p-2 shadow-pop">
      <p role="status" className="px-2 py-1 text-xs text-ink-soft">{matches.length
        ? (ru ? `Найдено: ${matches.length}` : `Matches: ${matches.length}`)
        : (ru ? "Совпадений не найдено." : "No matches found.")}</p>
      {matches.slice(0, limit).map(match => {
        const outside = !onCanvas(match);
        const savedOnly = outside && !inGraph(match);
        return <Button variant="quiet" size="sm" fullWidth key={JSON.stringify([match.id, match.txId])} onClick={() => choose(match)} className="focus-visible:bg-surface-2">
          <span className="block w-full min-w-0 py-1 text-left font-normal text-ink">
            <span className="text-xs text-ink-soft">{names[match.kind]}{savedOnly ? (ru ? " · Из снимка" : " · From snapshot") : outside && (ru ? " · Показать в полном графе" : " · Show in full graph")}</span>
            <span className="block break-all font-medium">{match.title}</span>
            {match.categories && <span className="block text-xs text-ink-soft">{match.categories.map(category => categoryNames[category][ru ? "ru" : "en"]).join(" · ")}</span>}
            {match.detail && <span className="block break-all text-xs text-ink-soft">{match.detail}</span>}
          </span>
        </Button>;
      })}
      {matches.length > limit && <Button variant="quiet" size="sm" onClick={() => setLimit(limit + 12)}>{ru ? "Показать ещё" : "Show more"}</Button>}
    </div>}
  </div>;
}
