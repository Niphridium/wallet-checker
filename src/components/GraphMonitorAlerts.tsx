"use client";

import { Bell, BellRing, Pause } from "lucide-react";
import type { Core } from "cytoscape";
import { createPortal } from "react-dom";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { ALERT_LABELS, ALERT_STATUSES, alertQueuePath, type AlertStatus, type MonitorAlert, type MonitoredWallet } from "@/lib/monitor/model";
import { graphAlertTransfers, shortAddr, type GraphEdge, type ReportGraph } from "@/lib/risk/graph";
import { chainLabel } from "@/lib/chains/chain";
import { ownerFetch } from "@/lib/api/client";

function useMonitorRead<T>(path: string, token: string, revision: number, retainWhileLoading = false) {
  const [result, setResult] = useState<{ path: string; revision: number; data?: T }>();
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await ownerFetch(path, token, { signal: controller.signal });
        if (!response.ok) throw new Error("monitor_read");
        const data: T = await response.json();
        if (!controller.signal.aborted) setResult({ path, revision, data });
      } catch {
        if (!controller.signal.aborted) setResult({ path, revision });
      }
    }
    void read();
    return () => controller.abort();
  }, [path, token, revision]);
  if (result?.path !== path) return undefined;
  if (result.revision === revision) return result;
  return retainWhileLoading && result.data ? result : undefined;
}

type OpenTransfer = (edge: GraphEdge, hash: string) => void;

function MonitorMarkers({ core, wallets, lang }: { core: Core; wallets: MonitoredWallet[]; lang: Lang }) {
  const layer = useRef<HTMLDivElement>(null);
  const host = core.container()?.parentElement;
  useLayoutEffect(() => {
    const overlay = layer.current;
    if (!overlay || core.destroyed()) return;
    function position() {
      if (!overlay || core.destroyed()) return;
      for (const link of overlay.querySelectorAll<HTMLAnchorElement>("a[data-node]")) {
        const node = core.getElementById(link.dataset.node!);
        const radius = node.isNode() ? node.renderedOuterHeight() / 2 : 0;
        const point = node.isNode() && node.renderedPosition();
        link.hidden = !point || !node.visible() || radius < 6 ||
          point.x < 0 || point.y < 0 || point.x > core.width() || point.y > core.height();
        if (!point || link.hidden) continue;
        const size = Math.min(18, Math.max(7, radius * 0.73));
        link.style.left = (point.x + radius * 0.83) + "px";
        link.style.top = (point.y - radius * 0.55) + "px";
        link.style.setProperty("--marker-size", size.toFixed(1) + "px");
      }
    }
    position();
    core.on("render", position);
    return () => { core.off("render", position); };
  }, [core, host, wallets]);
  if (!host) return null;
  const ru = lang === "ru";
  return createPortal(<div ref={layer} role="group" aria-label={ru ? "Мониторинг на узлах" : "Node monitoring"}
    className="pointer-events-none absolute inset-0 overflow-hidden">
    {wallets.map(wallet => {
      const count = wallet.new_alerts;
      const state = wallet.active ? (ru ? "Под наблюдением" : "Monitoring active") : (ru ? "Мониторинг на паузе" : "Monitoring paused");
      const status = count ? state + " · " + (ru ? "Новых алертов" : "New alerts") + " · " + count : state;
      const label = wallet.address + " · " + status;
      const path = count ? alertQueuePath(undefined, wallet.id, "new") : "/radar?wallet=" + wallet.id;
      const Icon = count ? BellRing : wallet.active ? Bell : Pause;
      return <a key={wallet.id} data-node={"a:" + wallet.address} href={href(path, lang)} target="_blank" rel="noopener noreferrer"
        aria-label={label} title={label} className={`graph-monitor-marker ${count ? "bg-warn text-paper" : wallet.active ? "bg-brand text-paper" : "bg-surface-2 text-ink-soft"}`}>
        <Icon aria-hidden="true" />
      </a>;
    })}
  </div>, host);
}

export function GraphMonitorAlerts({ graph, core, token, lang, onTransfer, revision: monitorRevision }: {
  graph: ReportGraph; core?: Core; revision: number; token: string; lang: Lang; onTransfer: OpenTransfer;
}) {
  const ru = lang === "ru";
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const revision = monitorRevision + refresh;
  useEffect(() => {
    const returned = () => { if (!document.hidden) setRefresh(value => value + 1); };
    document.addEventListener("visibilitychange", returned);
    return () => document.removeEventListener("visibilitychange", returned);
  }, []);
  const result = useMonitorRead<{ wallets: MonitoredWallet[] }>("/api/monitoring", token, revision, true);
  const wallets = useMemo(() => {
    const addresses = new Set(graph.nodes.map(node => node.address));
    return result?.data?.wallets?.filter(wallet => addresses.has(wallet.address))
      .sort((a, b) => b.new_alerts - a.new_alerts || (b.latest_alert?.created_at ?? "").localeCompare(a.latest_alert?.created_at ?? ""));
  }, [graph, result?.data]);
  const count = wallets?.reduce((sum, wallet) => sum + wallet.new_alerts, 0);
  return <div className="contents">
    {core && !core.destroyed() && wallets && wallets.length > 0 && <MonitorMarkers core={core} wallets={wallets} lang={lang} />}
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
      title={ru ? "Алерты на графе" : "Graph alerts"}
      className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-rule px-3 py-1 text-sm hover:border-brand max-[400px]:min-h-11 max-[400px]:min-w-11">
      <Bell size={16} aria-hidden="true" /><span className="max-[400px]:sr-only">{ru ? "Алерты на графе" : "Graph alerts"}</span>
      {count !== undefined && count > 0 && <span className="rounded bg-warn/15 px-2 font-medium text-warn">{ru ? "Новых" : "New"} · {count}</span>}
    </button>
    {open && <section aria-label={ru ? "Мониторинг видимых адресов" : "Visible wallet monitoring"} className="mt-2 max-h-72 basis-full overflow-auto rounded-lg border border-rule bg-paper p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-ink-soft" role="status">{!result ? (ru ? "Загружаем алерты…" : "Loading alerts…") : !wallets
          ? (ru ? "Не удалось загрузить алерты." : "Could not load alerts.")
          : wallets.length ? (ru ? "Отслеживаемых адресов на графе" : "Monitored wallets on graph") + " · " + wallets.length
          : (ru ? "Среди видимых адресов нет отслеживаемых. Мониторинг можно включить в карточке адреса." : "No visible wallets are monitored. Open a wallet on the graph to enable monitoring.")}</p>
        <button type="button" disabled={!result} className="min-h-9 text-brand underline" onClick={() => setRefresh(value => value + 1)}>{ru ? "Обновить" : "Refresh"}</button>
      </div>
      <ul className="divide-y divide-rule">{wallets?.map(wallet => {
        const latest = wallet.latest_alert;
        return <li key={wallet.id} className="space-y-1 py-2">
          <p className="break-all">{chainLabel(wallet.chain)} · {wallet.label && wallet.label + " · "}<span className="font-mono">{wallet.address}</span>
            {!wallet.active && <span className="ml-2 text-ink-soft">{ru ? "На паузе" : "Paused"}</span>}</p>
          <div className="flex flex-wrap items-center gap-x-4">
            {wallet.new_alerts > 0 && <a className="text-brand underline" target="_blank" rel="noopener noreferrer" href={href(alertQueuePath(undefined, wallet.id, "new"), lang)}>
              {ru ? "Новые алерты" : "New alerts"} · {wallet.new_alerts} ↗</a>}
            {latest && <button type="button" className="min-h-9 text-brand underline" aria-expanded={selected === wallet.id + "/history"}
              onClick={() => setSelected(selected === wallet.id + "/history" ? undefined : wallet.id + "/history")}>
              {ru ? "История алертов" : "Alert history"}</button>}
            {latest ? <button type="button" className="min-h-9 text-brand underline" aria-expanded={selected === latest.id}
              onClick={() => setSelected(selected === latest.id ? undefined : latest.id)}>
              {ru ? "Последний алерт" : "Latest alert"} · {ALERT_LABELS[latest.status][lang]} · {fmtDateTime(latest.created_at, lang)} UTC
            </button> : <span className="text-ink-soft">{ru ? "Алертов пока нет" : "No alerts yet"}</span>}
          </div>
          {latest && selected === wallet.id + "/history" && <WalletAlertHistory wallet={wallet} revision={revision} graph={graph} token={token} lang={lang} onTransfer={onTransfer} />}
          {latest && selected === latest.id && <LatestAlert key={latest.id} wallet={wallet} id={latest.id} revision={revision} graph={graph} token={token} lang={lang} onTransfer={onTransfer} />}
        </li>;
      })}</ul>
    </section>}
  </div>;
}

type AlertPanelProps = { wallet: MonitoredWallet; revision: number; graph: ReportGraph; token: string; lang: Lang; onTransfer: OpenTransfer };

function WalletAlertHistory({ wallet, revision, graph, token, lang, onTransfer }: AlertPanelProps) {
  const ru = lang === "ru";
  const [status, setStatus] = useState<AlertStatus | "all">("all");
  const [cursors, setCursors] = useState<{ before: string; beforeId: string }[]>([]);
  const page = cursors.length;
  const [expanded, setExpanded] = useState<string>();
  const [retry, setRetry] = useState(0);
  const query = new URLSearchParams({ monitor: wallet.id, status, ...cursors.at(-1) });
  const result = useMonitorRead<{ alerts: MonitorAlert[]; more: boolean }>("/api/monitor-alerts?" + query, token, revision + retry);
  const alerts = result?.data?.alerts.filter(alert => alert.monitor.address === wallet.address && alert.monitor.chain === wallet.chain);
  const last = alerts?.at(-1);
  return <section aria-label={ru ? "История алертов адреса" : "Wallet alert history"} className="space-y-2 border-l border-rule pl-3 text-sm">
    <label className="flex flex-wrap items-center gap-2">{ru ? "Статус" : "Status"}
      <select value={status} className="rounded border border-rule bg-paper p-2" onChange={event => {
        setStatus(event.target.value as typeof status); setCursors([]); setExpanded(undefined);
      }}>
        <option value="all">{ru ? "Все статусы" : "All statuses"}</option>
        {ALERT_STATUSES.map(value => <option value={value} key={value}>{ALERT_LABELS[value][lang]}</option>)}
      </select>
    </label>
    {!result ? <p role="status">{ru ? "Загружаем историю…" : "Loading history…"}</p>
      : !alerts ? <p role="status">{ru ? "Не удалось загрузить историю." : "Could not load history."}{" "}
        <button type="button" className="text-brand underline" onClick={() => setRetry(value => value + 1)}>{ru ? "Повторить" : "Retry"}</button></p>
      : !alerts.length ? <p role="status">{ru ? "На этой странице алертов нет." : "No alerts on this page."}</p>
      : <ol className="divide-y divide-rule">{alerts.map(alert => <li key={alert.id} className="py-1">
        <button className="min-h-9 text-left text-brand underline" type="button" aria-expanded={expanded === alert.id} onClick={() => setExpanded(expanded === alert.id ? undefined : alert.id)}>
          {fmtDateTime(alert.created_at, lang)} UTC · {ALERT_LABELS[alert.status][lang]}
        </button>
        {expanded === alert.id && <AlertDetail alert={alert} wallet={wallet} graph={graph} lang={lang} onTransfer={onTransfer} />}
      </li>)}</ol>}
    {(page > 0 || result?.data?.more) && <div className="flex flex-wrap items-center gap-3">
      <button type="button" disabled={page === 0} className="min-h-9 text-brand underline disabled:opacity-45" onClick={() => { setCursors(cursors.slice(0, -1)); setExpanded(undefined); }}>{ru ? "Назад" : "Previous"}</button>
      <span>{ru ? "Страница" : "Page"} {page + 1}</span>
      <button type="button" disabled={!result?.data?.more || !last} className="min-h-9 text-brand underline disabled:opacity-45" onClick={() => {
        if (last) { setCursors([...cursors, { before: last.created_at, beforeId: last.id }]); setExpanded(undefined); }
      }}>{ru ? "Дальше" : "Next"}</button>
    </div>}
  </section>;
}

function LatestAlert({ wallet, id, revision, graph, token, lang, onTransfer }: AlertPanelProps & { id: string }) {
  const ru = lang === "ru";
  const result = useMonitorRead<{ alerts: MonitorAlert[] }>("/api/monitor-alerts?" + new URLSearchParams({ monitor: wallet.id, alert: id }), token, revision);
  const alert = result?.data?.alerts?.find(item => item.id === id && item.monitor.chain === wallet.chain && item.monitor.address === wallet.address);
  if (!alert) return <p role="status">{!result ? (ru ? "Загрузка…" : "Loading…") : (ru ? "Алерт недоступен." : "Alert unavailable.")}</p>;
  return <AlertDetail alert={alert} wallet={wallet} graph={graph} lang={lang} onTransfer={onTransfer} />;
}

function AlertDetail({ wallet, graph, lang, onTransfer, alert }: Omit<AlertPanelProps, "token" | "revision"> & { alert: MonitorAlert }) {
  const ru = lang === "ru";
  const hashes = alert.changes.transactions ?? [];
  const connections = graphAlertTransfers(graph.edges, wallet.address, wallet.chain, hashes);
  return <div className="space-y-1 border-l border-rule pl-3 text-xs">
    {alert.changes.risk && <p>{ru ? "Изменение риска" : "Risk change"} · {alert.changes.risk.before} → {alert.changes.risk.after}{alert.changes.risk.previousScore != null && alert.changes.risk.score != null && <> · {alert.changes.risk.previousScore} → {alert.changes.risk.score}</>}</p>}
    {alert.changes.personalLists && <p>{ru ? "Совпадения с личными списками" : "Personal list matches"} · {alert.changes.personalLists.before} → {alert.changes.personalLists.after}</p>}
    <p role="status">{hashes.length ? (ru ? "Новые транзакции" : "New transactions") + " · " + hashes.length
      : (ru ? "В этом алерте нет новых транзакций." : "This alert contains no new transactions.")}</p>
    <ul>{hashes.map(hash => {
      const matches = connections.get(hash.toLowerCase());
      return <li key={hash} className="space-y-1 py-1"><span className="block break-all font-mono">{hash}</span>
        {matches?.size ? Array.from(matches.values(), ({ edge, txId }) => <button key={edge.id} type="button" className="mr-3 min-h-9 text-brand underline"
          onClick={() => onTransfer(edge, txId)}>{ru ? "На графе" : "On graph"} · {shortAddr(edge.source.slice(2))} → {shortAddr(edge.target.slice(2))}</button>)
          : <span className="text-ink-soft">{ru ? "Нет на видимых связях снимка" : "Outside the visible snapshot connections"}</span>}
      </li>;
    })}</ul>
    {alert.case_id && <a className="mr-4 text-brand underline" href={href("/cases/" + alert.case_id, lang)} target="_blank" rel="noopener noreferrer">
      {ru ? "Открыть кейс ↗" : "Open case ↗"}</a>}
    <a className="text-brand underline" href={href(alertQueuePath(alert.id, wallet.id), lang)} target="_blank" rel="noopener noreferrer">
      {ru ? "Открыть алерт ↗" : "Open alert ↗"}</a>
  </div>;
}
