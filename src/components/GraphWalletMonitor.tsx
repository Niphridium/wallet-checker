"use client";

import { useEffect, useState } from "react";
import { href, type Lang } from "@/lib/i18n";
import { monitorActionError, monitorAddressPath } from "@/programs/graph/radar/model";
import { useBrowserSession } from "@/lib/storage/use-session";
import { ownerFetch } from "@/lib/api/client";
import { Button } from "@/components/ui/Button";
import { Switch } from "@/components/ui/Switch";

type Monitor = { id: string; active: boolean };

/**
 * «На радаре» in the node inspector (05-app.md, г): the switch starts, resumes or pauses the monitoring of the address. The
 * first start runs a check by OFAC and on-chain data; the card of the address stays on the radar page.
 */
export function GraphWalletMonitor({ address, lang, token, url, publicKey }: {
  address: string; lang: Lang; token?: string; url?: string; publicKey?: string;
}) {
  const session = useBrowserSession(url, publicKey);
  const access = token ?? session?.access_token;
  const ru = lang === "ru";
  if (access) return <Watch key={access + address} token={access} address={address} lang={lang} />;
  if (session === undefined && url && publicKey) return null;
  return <a className="link inline-flex min-h-11 items-center text-sm" target="_blank" rel="noopener noreferrer"
    href={href("/account", lang) + "?" + new URLSearchParams({ next: href(monitorAddressPath(address), lang) })}>
    {ru ? "Войти, чтобы взять на радар ↗" : "Sign in to monitor ↗"}</a>;
}

function Watch({ address, lang, token }: { address: string; lang: Lang; token: string }) {
  const ru = lang === "ru";
  const [monitor, setMonitor] = useState<Monitor | null>();
  const [revision, setRevision] = useState(0);
  const [readFailed, setReadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    ownerFetch("/api/monitoring?" + new URLSearchParams({ address }), token, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!controller.signal.aborted) setMonitor(result.monitor);
      })
      .catch(() => { if (!controller.signal.aborted) setReadFailed(true); });
    return () => controller.abort();
  }, [address, revision, token]);

  async function change(on: boolean) {
    if (busy || monitor === undefined) return;
    setBusy(true);
    setMessage("");
    try {
      const json = on ? (monitor ? { action: "resume", id: monitor.id } : { action: "add", address }) : monitor && { action: "pause", id: monitor.id };
      if (!json) return;
      const response = await ownerFetch("/api/monitoring", token, { method: "POST", json });
      if (!response.ok) throw new Error((await response.json()).error);
      setMonitor(undefined);
      setRevision(n => n + 1);
    } catch (error) { setMessage(monitorActionError(error instanceof Error ? error.message : "", ru)); }
    finally { setBusy(false); }
  }

  // The switch sits in the row of node actions; the lines under it wrap after the whole row.
  const line = "order-last basis-full text-xs";
  return <>
    <Switch checked={Boolean(monitor?.active)} disabled={busy || monitor === undefined} onChange={on => void change(on)}>
      {ru ? "На радаре" : "On radar"}
    </Switch>
    {monitor && <p className={`${line} text-ink-soft`}>{monitor.active ? "" : (ru ? "На паузе · " : "Paused · ")}
      <a className="link inline-flex min-h-11 items-center" target="_blank" rel="noopener noreferrer" href={href("/radar?wallet=" + monitor.id, lang)}>
        {ru ? "Карточка на радаре ↗" : "Radar card ↗"}</a></p>}
    {monitor === null && <p className={`${line} text-ink-soft`}>{ru ? "Включение запустит первую проверку по OFAC и ончейн-данным." : "Turning it on runs a first OFAC and on-chain check."}</p>}
    {readFailed && <p role="status" className={`${line} flex flex-wrap items-center gap-x-2 text-ink-soft`}>
      {ru ? "Не удалось узнать, на радаре ли адрес." : "Could not load the monitoring status."}
      <Button size="sm" onClick={() => { setReadFailed(false); setRevision(n => n + 1); }}>{ru ? "Повторить" : "Retry"}</Button>
    </p>}
    {message && <p role="alert" className={`${line} text-warn-text`}>{message}</p>}
  </>;
}
