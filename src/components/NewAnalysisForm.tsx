"use client";

import { useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import { requestDeepChecks, type DeepCheckRun } from "@/lib/cases/deep-check-jobs";
import { validateAddress } from "@/lib/chains/address";
import { href, type Lang } from "@/lib/i18n";
import { fundSourcePath } from "@/lib/reports/fund-source-location";
import { addressErrorText } from "@/lib/i18n/report";
import { browserStorage } from "@/lib/storage/browser";

const field = "mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm";

export function NewAnalysisForm({ mode, lang, url, publicKey, initialAddress }: {
  mode: "wallet" | "trace"; lang: Lang; url?: string; publicKey?: string; initialAddress?: string;
}) {
  const router = useRouter();
  const ru = lang === "ru";
  const trace = mode === "trace";
  const [depth, setDepth] = useState("standard");
  const [first, setFirst] = useState(initialAddress ?? "");
  const [second, setSecond] = useState("");
  const [notes, setNotes] = useState("");
  const [session, setSession] = useState<Session | null>();
  const [error, setError] = useState("");
  const [caseUrl, setCaseUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const pending = useRef<{ key: string; id: string; runs: DeepCheckRun[] } | null>(null);
  const needsCase = trace || depth === "deep";
  const savedFlow = depth === "sources" || depth === "destinations" || depth === "coinjoin";
  const storageReady = Boolean(url && publicKey);
  const available = !needsCase || Boolean(session);

  useEffect(() => {
    if (!url || !publicKey) return;
    const { data } = browserStorage(url, publicKey).auth.onAuthStateChange((_event, current) => setSession(current));
    return () => data.subscription.unsubscribe();
  }, [url, publicKey]);

  async function start() {
    if (running.current || !available) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const source = await validateAddress(first);
      if (!source.ok) {
        setError(addressErrorText(source, lang));
        return;
      }
      if (!trace && savedFlow) {
        if (depth === "coinjoin" && source.chain !== "bitcoin") {
          setError(ru ? "Для разбора признаков CoinJoin введите адрес Bitcoin." : "Enter a Bitcoin address to review CoinJoin patterns.");
          return;
        }
        const mode = depth === "coinjoin" ? "coinjoin" : depth === "destinations" ? "fund-destinations" : "fund-sources";
        router.push(href(fundSourcePath({ chain: source.chain, address: source.address, page: 0, mode }), lang));
        return;
      }
      const addresses = [source.address];
      if (trace) {
        const target = await validateAddress(second);
        if (!target.ok) {
          setError(addressErrorText(target, lang));
          return;
        }
        if (target.chain !== source.chain || target.address === source.address) {
          setError(ru ? "Введите два разных адреса одной сети." : "Enter two different addresses on the same network.");
          return;
        }
        addresses.push(target.address);
      }
      if (!needsCase) {
        router.push(href(`/report/${encodeURIComponent(source.address)}`, lang));
        return;
      }
      if (!session) return;
      const key = JSON.stringify([session.user.id, addresses, notes.trim()]);
      if (pending.current?.key !== key) {
        pending.current = { key, id: crypto.randomUUID(), runs: addresses.map(address => ({ address, runId: crypto.randomUUID() })) };
        setCaseUrl("");
      }
      const { id, runs } = pending.current;
      const network = source.chain === "bitcoin" ? "BTC" : "TRON";
      const title = trace ? (ru ? "Трассировка" : "Transfer tracing") : (ru ? "Глубокая проверка" : "Deep check");
      const response = await fetch("/api/cases", {
        method: "POST", cache: "no-store",
        headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ id, addresses, notes: notes.trim(), title: `${title} · ${network} · ${source.address.slice(0, 10)}…` }),
      });
      if (!response.ok) throw new Error(response.status === 429 ? "rate_limit" : "case_unavailable");
      const path = href(`/cases/${id}`, lang);
      setCaseUrl(path);
      await requestDeepChecks(`/api/cases/${id}/deep-check/jobs`, session.access_token, runs);
      router.push(trace ? `${path}?trace=1#deep-check` : `${path}#deep-check`);
      pending.current = null;
    } catch (failure) {
      setError(failure instanceof Error && failure.message === "rate_limit"
        ? (ru ? "Достигнут лимит проверок. Повторите позже." : "Check limit reached. Try again later.")
        : (ru ? "Анализ не завершился. Можно повторить запуск или открыть созданный кейс, если он уже доступен."
          : "The analysis did not finish. Retry, or open the case if one was created."));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return <form className="glass rounded-xl p-5 sm:p-6" onSubmit={event => { event.preventDefault(); void start(); }}>
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <div className={`grid gap-4 ${trace ? "sm:grid-cols-2" : ""}`}>
        <label className="block min-w-0 text-sm">
          {trace ? (ru ? "Отправитель" : "Sender") : (ru ? "Адрес кошелька TRON или BTC" : "TRON or BTC wallet address")}
          <input className={`${field} font-mono`} value={first} onChange={event => setFirst(event.target.value)}
            autoComplete="off" spellCheck={false} required maxLength={100} />
        </label>
        {trace && <label className="block min-w-0 text-sm">
          {ru ? "Получатель" : "Recipient"}
          <input className={`${field} font-mono`} value={second} onChange={event => setSecond(event.target.value)}
            autoComplete="off" spellCheck={false} required maxLength={100} />
        </label>}
      </div>
      {!trace && <label className="block text-sm">
        {ru ? "Режим проверки" : "Check depth"}
        <select className={field} value={depth} onChange={event => setDepth(event.target.value)}>
          <option value="standard">{ru ? "Обычная" : "Standard"}</option>
          <option value="sources">{ru ? "Источники средств из сохранённого отчёта" : "Sources of funds from a saved report"}</option>
          <option value="destinations">{ru ? "Куда ушли средства из сохранённого отчёта" : "Fund destinations from a saved report"}</option>
          <option value="coinjoin">{ru ? "Признаки CoinJoin в снимке BTC" : "CoinJoin patterns in a BTC snapshot"}</option>
          <option value="deep">{ru ? "Глубокая" : "Deep"}</option>
        </select>
      </label>}
      {needsCase && <label className="block text-sm">
        {ru ? "Заметка для кейса (необязательно)" : "Case note (optional)"}
        <textarea className={field} value={notes} onChange={event => setNotes(event.target.value)} maxLength={2000} rows={2} />
      </label>}
      <div className="space-y-2 border-t border-rule pt-4 text-sm">
        <p><span className="font-medium">{ru ? "Источники" : "Sources"}</span> · {trace
          ? (ru ? "Транзакции блокчейна для поиска пути" : "Blockchain transactions for finding a path")
          : savedFlow ? (ru ? "Сохранённые отчёты из вашего кабинета" : "Saved reports in your account")
          : (ru ? "OFAC SDN, блокчейн и доступные источники оценки риска. Для TRON также проверяется заморозка USDT." : "OFAC SDN, blockchain activity and available risk sources. TRON checks also cover USDT freezes.")}</p>
        {needsCase && <p className="text-ink-soft">{ru
          ? "Результат сохраняется в новом приватном кейсе. На адрес — до 800 переводов USDT-TRC20 или 100 транзакций BTC."
          : "Results are saved in a new private case. Each address is checked for up to 800 USDT-TRC20 transfers or 100 BTC transactions."}</p>}
      </div>
      {needsCase && !session && <p className="text-sm text-ink-soft">{!storageReady
        ? (ru ? "Хранилище кейсов не подключено." : "Case storage is not connected.")
        : session === undefined ? (ru ? "Проверяем вход…" : "Checking your session…")
          : <a className="text-brand underline" href={href("/account", lang)}>{ru ? "Войдите, чтобы сохранить результат в кейсе" : "Sign in to save the result in a case"}</a>}</p>}
      <button disabled={!available} className="rounded-lg bg-brand px-5 py-2.5 text-sm font-semibold text-brand-ink disabled:opacity-50">
        {trace ? (ru ? "Найти путь" : "Find path") : savedFlow ? (ru ? "Выбрать снимок" : "Choose snapshot") : (ru ? "Запустить проверку" : "Run check")}
      </button>
    </fieldset>
    {error && <p className="mt-3 text-sm text-warn" role="alert">{error}</p>}
    {caseUrl && <a className="mt-3 inline-block text-sm text-brand underline" href={caseUrl}>{ru ? "Открыть кейс" : "Open case"}</a>}
  </form>;
}

