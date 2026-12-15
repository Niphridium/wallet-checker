import { Fragment, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { ConnectionPeriod, GraphEdgeTransactions } from "@/components/GraphEdgeTransactions";
import { getDict, type Lang } from "@/lib/i18n";
import { shortAddr, type GraphEdge } from "@/lib/risk/graph";
import { edgeAmount } from "@/lib/risk/graph-transfer-filter";

import type { CaseAnnotation } from "@/lib/cases/annotations";

const PAGE_SIZE = 25;

export type ConnectionTableHandle = { showAll: () => void; showConnection: (id: string, txId?: string) => void };

export function GraphConnectionTable({ ref, lang, visible, matching, labels, annotations, onLocate }: {
  ref?: Ref<ConnectionTableHandle>;
  annotations?: CaseAnnotation[];
  lang: Lang;
  visible: GraphEdge[];
  matching: GraphEdge[];
  labels: ReadonlyMap<string, string>;
  onLocate?: (edge: GraphEdge) => void;
}) {
  const ru = lang === "ru";
  const locale = getDict(lang).locale;
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [expanded, setExpanded] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const rows = all ? matching : visible;
  const summary = useRef<HTMLElement>(null);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const [requestedRow, setRequestedRow] = useState<{ id: string; txId?: string }>();
  useImperativeHandle(ref, () => ({
    showAll() {
      setAll(true);
      setLimit(PAGE_SIZE);
      setOpen(true);
      setExpanded("");
      setRequestedRow(undefined);
      summary.current?.focus({ preventScroll: true });
      summary.current?.scrollIntoView({ block: "center" });
    },
    showConnection(id, txId) {
      const index = rows.findIndex(edge => edge.id === id);
      if (index < 0) return;
      setOpen(true);
      setExpanded(id);
      setLimit(current => Math.max(current, PAGE_SIZE * (1 + Math.floor(index / PAGE_SIZE))));
      setRequestedRow({ id, txId });
    },
  }), [rows]);
  useEffect(() => {
    if (!requestedRow) return;
    selectedButton.current?.focus({ preventScroll: true });
    selectedButton.current?.scrollIntoView({ block: "center" });
  }, [requestedRow]);
  const visibleIds = open && all ? new Set(visible.map(edge => edge.id)) : undefined;
  const title = ru ? "Таблица связей" : "Connection table";
  const address = (id: string) => labels.get(id) ?? id;
  return <details open={open} className="mt-3 min-w-0 rounded-xl border border-rule bg-paper"
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary ref={summary} className="cursor-pointer px-3 py-3 text-sm font-semibold">
      {title} <span className="ml-1 font-normal text-ink-soft">
        {visible.length} {ru ? "из" : "of"} {matching.length}
      </span>
    </summary>
    {open && <div className="min-w-0 px-3 pb-3">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        {ru ? "Показать связи" : "Show connections"}
        <select value={all ? "all" : "visible"} className="rounded-md border border-rule bg-paper px-2 py-2"
          onChange={event => { setAll(event.target.value === "all"); setLimit(PAGE_SIZE); }}>
          <option value="visible">{ru ? "На графе" : "On canvas"} · {visible.length}</option>
          <option value="all">{ru ? "Все по фильтрам" : "All matching filters"} · {matching.length}</option>
        </select>
      </label>
      {rows.length ? <div className="mt-2 overflow-x-auto">
        <table aria-label={title} className="w-full text-left text-xs sm:text-sm">
          <thead className="text-ink-soft"><tr>
            <th scope="col" className="py-2 pr-2">{ru ? "Откуда → куда" : "From → to"}</th>
            <th scope="col" className="py-2 pr-2">{ru ? "Объём" : "Volume"}</th>
            <th scope="col" className="py-2 pr-2">{ru ? "Даты переводов (UTC)" : "Transfer dates (UTC)"}</th>
            <th scope="col" className="py-2">{ru ? "Хеши в снимке" : "Saved hashes"}</th>
          </tr></thead>
          <tbody>{rows.slice(0, limit).map(edge => {
            const from = address(edge.source);
            const to = address(edge.target);
            const selected = expanded === edge.id;
            return <Fragment key={[edge.id, edge.source, edge.target, edge.asset].join("|")}>
              <tr className="border-t border-rule align-top">
                <td className="py-1 pr-2"><button ref={selected ? selectedButton : undefined} type="button" aria-expanded={selected}
                  className="min-h-11 text-left font-mono text-brand underline"
                  onClick={() => setExpanded(selected ? "" : edge.id)}>
                  {shortAddr(from)} → {shortAddr(to)}
                </button>
                {onLocate && <button type="button" className="block min-h-11 text-left text-brand underline"
                  aria-label={`${ru ? "Показать на графе" : "Show on graph"} · ${shortAddr(from)} → ${shortAddr(to)} · ${edge.asset ?? ""}`}
                  onClick={() => onLocate(edge)}>{ru ? "Показать на графе" : "Show on graph"}</button>}
                {visibleIds && !visibleIds.has(edge.id) && <span className="block pb-1 text-ink-soft">{ru ? "Вне графа" : "Off canvas"}</span>}</td>
                <td className="py-3 pr-2 tabular-nums">{edgeAmount(edge, locale)} {edge.asset}</td>
                <td className="py-3 pr-2"><ConnectionPeriod edge={edge} lang={lang} /></td>
                <td className="py-3 tabular-nums">{edge.transactions?.length ?? 0}</td>
              </tr>
              {selected && <tr><td colSpan={4} className="bg-surface-2 p-3">
                <dl className="text-xs"><dt>{ru ? "Отправитель" : "Sender"}</dt><dd className="mb-1 break-all font-mono">{from}</dd>
                  <dt>{ru ? "Получатель" : "Recipient"}</dt><dd className="break-all font-mono">{to}</dd></dl>
                <GraphEdgeTransactions annotations={annotations} edge={edge} lang={lang} hit={requestedRow?.id === edge.id ? requestedRow : undefined} />
              </td></tr>}
            </Fragment>;
          })}</tbody>
        </table>
      </div> : <p className="mt-3 text-sm text-ink-soft">{matching.length
        ? (ru ? "Все подходящие связи скрыты на графе." : "All matching connections are hidden on the canvas.")
        : (ru ? "В текущем виде нет связей переводов." : "No transfer connections in this view.")}</p>}
      {rows.length > limit && <button type="button" className="mt-2 min-h-11 text-sm text-brand underline"
        onClick={() => setLimit(count => count + PAGE_SIZE)}>{ru ? "Показать ещё" : "Show more"} · {Math.min(PAGE_SIZE, rows.length - limit)}</button>}
    </div>}
  </details>;
}
