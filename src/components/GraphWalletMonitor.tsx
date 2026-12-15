"use client";

import { useEffect, useState } from "react";
import { href, type Lang } from "@/lib/i18n";
import { monitorActionError, monitorAddressPath } from "@/lib/monitor/model";
import { useBrowserSession } from "@/lib/storage/use-session";

type Monitor = { id: string; active: boolean };
const button = "min-h-10 rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand disabled:opacity-50";

export function GraphWalletMonitor({ address, lang, token, url, publicKey, onChanged }: {
  address: string; lang: Lang; token?: string; url?: string; publicKey?: string; onChanged?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const session = useBrowserSession(url, publicKey);
  const access = token ?? session?.access_token;
  const ru = lang === "ru";
  return <details className="rounded-lg border border-rule px-3 py-2 text-sm" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">{ru ? "Мониторинг адреса" : "Wallet monitoring"}</summary>
    {open && (access ? <Watch key={access} token={access} address={address} lang={lang} onChanged={onChanged} /> : session === undefined && url && publicKey
      ? <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>
      : <a className="mt-2 inline-block text-brand underline" target="_blank" rel="noopener noreferrer"
        href={href("/account", lang) + "?" + new URLSearchParams({ next: href(monitorAddressPath(address), lang) })}>
        {ru ? "Войти для мониторинга ↗" : "Sign in to monitor ↗"}</a>)}
  </details>;
}

function Watch({ address, lang, token, onChanged }: { address: string; lang: Lang; token: string; onChanged?: () => void }) {
  const ru = lang === "ru";
  const [monitor, setMonitor] = useState<Monitor | null>();
  const [revision, setRevision] = useState(0);
  const [readFailed, setReadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch("/api/monitoring?" + new URLSearchParams({ address }), {
          headers: { Authorization: "Bearer " + token }, cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!controller.signal.aborted) setMonitor(result.monitor);
      } catch { if (!controller.signal.aborted) setReadFailed(true); }
    }
    void read();
    return () => controller.abort();
  }, [address, revision, token]);

  async function enable() {
    if (busy || monitor === undefined || monitor?.active) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/monitoring", { method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify(monitor ? { action: "resume", id: monitor.id } : { action: "add", address }),
      });
      if (!response.ok) throw new Error((await response.json()).error);
      onChanged?.();
      setMonitor(undefined);
      setRevision(n => n + 1);
    } catch (error) { setMessage(monitorActionError(error instanceof Error ? error.message : "", ru)); }
    finally { setBusy(false); }
  }

  if (readFailed) return <div className="mt-2 space-y-1">
    <p role="status">{ru ? "Не удалось узнать статус мониторинга." : "Could not load monitoring status."}</p>
    <button type="button" className={button} onClick={() => { setReadFailed(false); setRevision(n => n + 1); }}>{ru ? "Повторить" : "Retry"}</button>
  </div>;
  if (monitor === undefined) return <p className="mt-2" role="status">{ru ? "Загружаем статус…" : "Loading status…"}</p>;
  return <div className="mt-2 space-y-2">
    <p role="status">{monitor ? (monitor.active ? (ru ? "Отслеживается" : "Monitoring active") : (ru ? "На паузе" : "Paused"))
      : (ru ? "При включении мониторинга запустится первая проверка по OFAC и ончейн-данным." : "Starting monitoring runs an initial OFAC and on-chain check.")}</p>
    {!monitor?.active && <button type="button" className={button} disabled={busy} onClick={() => void enable()}>
      {busy ? (ru ? "Включаем…" : "Enabling…") : monitor ? (ru ? "Возобновить" : "Resume") : (ru ? "Начать мониторинг" : "Start monitoring")}
    </button>}
    {monitor && <a className="block text-brand underline" target="_blank" rel="noopener noreferrer" href={href("/radar?wallet=" + monitor.id, lang)}>
      {ru ? "Открыть карточку мониторинга ↗" : "Open monitored wallet ↗"}</a>}
    {message && <p role="alert" className="text-warn">{message}</p>}
  </div>;
}
