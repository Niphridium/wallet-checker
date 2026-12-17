import { useEffect, useMemo, useState } from "react";
import type { Core } from "cytoscape";
import { TRON_ADDRESS_RE } from "@/lib/chains/tron";
import type { ReportGraph } from "@/lib/risk/graph";
import { formatGraphUnits, transferTimeMatches, type TransferFilter } from "@/lib/risk/graph-transfer-filter";
import { aggregatePeerLinks, PEER_LINK_LIMITS, peerLinkHiddenByDefault, type PeerHistory } from "@/lib/risk/peer-links-core";
import { Button } from "@/components/ui/Button";
import { shortAddr } from "@/shared/short-addr";

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

async function readBatch(addresses: string[], members: string[], signal: AbortSignal): Promise<PeerHistory[]> {
  const body = JSON.stringify({ addresses, members: members.length <= PEER_LINK_LIMITS.members ? members : undefined });
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetch("/api/graph/peer-links", { method: "POST", headers: { "Content-Type": "application/json" }, body, signal });
    } catch (error) {
      if (signal.aborted || attempt >= 2) throw error;
      await wait(1500 * (attempt + 1), signal);
      continue;
    }
    if (response.ok) return (await response.json()).histories;
    const retryAfter = Number(response.headers.get("Retry-After"));
    // A used-up daily limit answers with the time until the next UTC day: stop instead of waiting for it.
    if ((response.status !== 429 && response.status < 500) || attempt >= 2 || retryAfter > 60) throw Error("Peer history unavailable");
    await wait(Math.max(1, retryAfter || (response.status === 429 ? 60 : 2)) * 1000, signal);
  }
}

export function GraphPeerLinks({ graph, snapshot, cy, ru, filter }: {
  graph: ReportGraph; snapshot: ReportGraph; cy?: Core; ru: boolean; filter?: TransferFilter;
}) {
  const roots = graph.nodes.filter(n => n.type === "address");
  const omit = roots.length === 1 && graph.edges.some(e => e.kind === "transfer") ? roots[0].id : undefined;
  const key = [...new Set(graph.nodes.flatMap(n => n.id !== omit && n.address && TRON_ADDRESS_RE.test(n.address) ? [n.address] : []))].sort().join(",");
  const members = useMemo(() => key ? key.split(",") : [], [key]);
  const [batch, setBatch] = useState<{ key: string; histories: PeerHistory[]; done: boolean }>();
  const [retry, setRetry] = useState(0);
  const [picked, setPicked] = useState("");
  // Слой скрытых связей: пары «сервис – сервис» по умолчанию не рисуются, но посчитаны и доступны.
  const [showHidden, setShowHidden] = useState(false);
  const observations = snapshot.categoryObservations ?? graph.categoryObservations;
  const services = useMemo(() => new Set((observations ?? []).flatMap(o => o.category === "service" ? [o.address] : [])), [observations]);
  useEffect(() => {
    if (members.length < 2) return;
    const controller = new AbortController();
    const { signal } = controller;
    const run = async () => {
      await wait(250, signal);
      const collected = new Map<string, PeerHistory>();
      let queue = members;
      for (let pass = 0; pass < 4 && queue.length; pass++) {
        if (pass) await wait(5000 * pass, signal);
        for (let i = 0; i < queue.length; i += PEER_LINK_LIMITS.batch) {
          const addresses = queue.slice(i, i + PEER_LINK_LIMITS.batch);
          let histories;
          try { histories = await readBatch(addresses, members, signal); }
          catch {
            if (signal.aborted) return;
            histories = addresses.map(address => ({ address, failed: true, truncated: false, events: [] }));
          }
          if (signal.aborted) return;
          for (const history of histories) collected.set(history.address, history);
          setBatch({ key, histories: [...collected.values()], done: false });
        }
        queue = [...collected.values()].filter(h => h.failed).map(h => h.address);
      }
      setBatch({ key, histories: [...collected.values()], done: true });
    };
    void run().catch(error => { if (!signal.aborted) console.error("Peer graph scan failed", error.name); });
    return () => controller.abort();
  }, [members, key, retry]);

  const existing = useMemo(() => new Set(snapshot.edges.flatMap(e => e.kind === "transfer" && e.asset === "USDT"
    ? [e.source.slice(2) + ">" + e.target.slice(2)] : [])), [snapshot.edges]);
  const links = useMemo(() => {
    if (batch?.key !== key) return [];
    const histories = filter ? batch.histories.map(h => ({ ...h, events: h.events.filter(e => transferTimeMatches(e.timestamp, filter)) })) : batch.histories;
    return aggregatePeerLinks(histories, new Set(members), existing).filter(l => BigInt(l.units) >= (filter?.minimum ?? BigInt(0)));
  }, [key, members, batch, existing, filter]);
  const locale = ru ? "ru-RU" : "en-US";
  useEffect(() => {
    if (!cy || cy.destroyed()) return;
    const elements = links.filter(l => cy.getElementById("a:" + l.from).nonempty() && cy.getElementById("a:" + l.to).nonempty())
      .flatMap(l => {
        const hidden = peerLinkHiddenByDefault(l, services);
        if (hidden && !showHidden) return [];
        return [{ data: { id: "peer:" + l.from + ">" + l.to, source: "a:" + l.from, target: "a:" + l.to, kind: "peer", w: 2,
          label: formatGraphUnits(l.units, "USDT", locale) + " USDT (×" + l.txCount + ")" }, classes: hidden ? "peer-link peer-hidden" : "peer-link" }];
      });
    const added = cy.add(elements);
    // показанные по запросу скрытые связи — бледные и пунктирные, чтобы не спорить с основными
    added.filter(".peer-hidden").style({ opacity: 0.45, "line-style": "dashed" });
    const tap = (event: { target: { id(): string } }) => setPicked(event.target.id().slice(5));
    cy.on("tap", "edge.peer-link", tap);
    return () => { if (!cy.destroyed()) { cy.off("tap", "edge.peer-link", tap); added.remove(); } };
  }, [cy, links, locale, services, showHidden]);
  if (members.length < 2) return null;
  const checked = batch?.key === key ? batch.histories.length : 0;
  const failed = batch?.key === key ? batch.histories.filter(h => h.failed).length : 0;
  const chosen = links.find(l => l.from + ">" + l.to === picked);
  const hiddenCount = links.filter(l => peerLinkHiddenByDefault(l, services)).length;
  return <section aria-label={ru ? "Связи между адресами" : "Links between addresses"} className="mt-2 text-sm">
    <p role="status" className="text-ink-soft"><strong>{ru ? "Связи между адресами" : "Links between addresses"} · {links.length}</strong>
      {" · "}{ru ? "История USDT" : "USDT history"} · {checked - failed}/{members.length}
      {!(batch?.key === key && batch.done) && (ru ? " · загружаем…" : " · loading…")}
      {failed > 0 && (ru ? ` · недоступно: ${failed}` : ` · unavailable: ${failed}`)}
      {hiddenCount > 0 && (ru ? ` · скрыто: ${hiddenCount}` : ` · hidden: ${hiddenCount}`)}</p>
    {hiddenCount > 0 && <Button variant="quiet" size="sm" className="mr-3" aria-pressed={showHidden}
      title={ru ? "Связи между двумя известными сервисами скрыты по умолчанию" : "Links between two known services are hidden by default"}
      onClick={() => setShowHidden(value => !value)}>{showHidden ? (ru ? "Убрать скрытые связи" : "Hide service-to-service links") : (ru ? "Показать скрытые связи" : "Show hidden links")}</Button>}
    {failed > 0 && batch?.done && <Button variant="quiet" size="sm" onClick={() => { setBatch(undefined); setRetry(n => n + 1); }}>{ru ? "Повторить поиск" : "Retry search"}</Button>}
    <details className="text-xs text-ink-soft"><summary className="tap cursor-pointer py-3">{ru ? "Источник и найденные пары" : "Source and matched pairs"}</summary>
      <p>{ru ? "TronGrid · до 200 последних подтверждённых переводов USDT каждого адреса на момент открытия. Новые пары отмечены зелёными дугами." : "TronGrid · up to the latest 200 confirmed USDT transfers per address at opening. Green arrows show additional pairs."}</p>
      <ul className="max-h-48 overflow-auto">{links.map(l => <li key={l.from + l.to}><Button variant="quiet" size="sm" onClick={() => setPicked(l.from + ">" + l.to)}>{shortAddr(l.from)} → {shortAddr(l.to)} · {formatGraphUnits(l.units, "USDT", locale)} USDT</Button>{peerLinkHiddenByDefault(l, services) && (ru ? " · сервис–сервис, скрыта" : " · service to service, hidden")}</li>)}</ul>
    </details>
    {chosen && <div className="break-all rounded-md border border-rule p-2 text-xs">
      <p>{ru ? "Отправитель" : "Sender"} · {chosen.from}</p><p>{ru ? "Получатель" : "Recipient"} · {chosen.to}</p>
      <p>{formatGraphUnits(chosen.units, "USDT", locale)} USDT · {ru ? "Транзакций" : "Transactions"} · {chosen.txCount}</p>
      <a className="link inline-flex tap items-center" href={"https://tronscan.org/#/transaction/" + chosen.latest.txId} target="_blank" rel="noopener noreferrer">{ru ? "Последняя транзакция в TRONSCAN" : "Latest transaction on TRONSCAN"}</a>
      <Button variant="quiet" size="sm" className="ml-3" onClick={() => setPicked("")}>{ru ? "Закрыть" : "Close"}</Button>
    </div>}
  </section>;
}
