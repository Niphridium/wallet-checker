"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  workspaceResultPath, workspaceSearchModes, workspaceSearchPath,
  type WorkspaceSearchMode, type WorkspaceSearchResponse, type WorkspaceSearchResult,
} from "@/lib/analysis/workspace-search";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { transactionSearchQuery } from "@/lib/transactions/model";

const copy = {
  ru: {
    search: "Поиск", hint: "Введите адрес TRON или BTC, хеш транзакции или название кейса.",
    query: "Запрос", type: "Что искать", auto: "Авто", address: "Адрес", transaction: "Транзакция", case: "Кейс",
    signedOut: "Войдите, чтобы искать по своим материалам", loading: "Ищем в сохранённых материалах…",
    invalidAddress: "Проверьте адрес основной сети TRON или BTC.", invalidHash: "Введите хеш из 64 шестнадцатеричных символов.",
    rateLimit: "Слишком много запросов. Повторите через минуту.", error: "Не удалось выполнить поиск.",
    empty: "В сохранённых материалах совпадений нет.", retry: "Повторить", open: "Открыть", results: "Результаты",
    version: "версия", previous: "Назад", next: "Дальше", page: "Страница",
    report: "Отчёт о риске", alert: "Алерт", monitor: "Отслеживаемый кошелёк", personal_list: "Личный список",
    labels: "Посмотреть метки адреса", checkAddress: "Проверить адрес", analyzeTron: "Анализ TRON", analyzeBtc: "Анализ BTC",
  },
  en: {
    search: "Search", hint: "Enter a TRON or BTC address, a transaction hash or a case name.",
    query: "Search query", type: "Search type", auto: "Auto", address: "Address", transaction: "Transaction", case: "Case",
    signedOut: "Sign in to search your records", loading: "Searching saved records…",
    invalidAddress: "Enter a valid TRON or BTC mainnet address.", invalidHash: "Enter a 64-character hexadecimal transaction hash.",
    rateLimit: "Too many requests. Try again in a minute.", error: "Could not complete the search.",
    empty: "No matches in your saved records.", retry: "Retry", open: "Open", results: "Results",
    version: "version", previous: "Previous", next: "Next", page: "Page",
    report: "Risk report", alert: "Alert", monitor: "Monitored wallet", personal_list: "Personal list",
    labels: "View address labels", checkAddress: "Check address", analyzeTron: "Analyze TRON", analyzeBtc: "Analyze BTC",
  },
};

const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand focus-visible:outline-2 focus-visible:outline-brand";
const field = "mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2.5 text-sm focus:border-brand";

type SearchPage = { query: string; mode: WorkspaceSearchMode; page: number };
type SearchError = "invalid_address" | "invalid_hash" | "rate_limit" | "unavailable";

export function WorkspaceSearchLink({ lang }: { lang: Lang }) {
  const router = useRouter();
  const path = href("/search", lang);
  const label = copy[lang].search;
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.defaultPrevented
        || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      const input = document.getElementById("workspace-query");
      if (input) input.focus();
      else router.push(path);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [path, router]);
  return <Link href={path} className={`${button} size-11 shrink-0 sm:w-auto`} aria-label={label} aria-keyshortcuts="Control+K Meta+K">
    <Search size={18} aria-hidden />
    <span className="hidden sm:inline">{label}</span>
    <kbd aria-hidden className="hidden rounded border border-rule px-1.5 text-xs text-ink-soft xl:inline">⌘ / Ctrl K</kbd>
  </Link>;
}

export function WorkspaceSearch({ lang, url, publicKey, initial }: {
  lang: Lang; url: string; publicKey: string; initial: SearchPage;
}) {
  const session = useBrowserSession(url, publicKey);
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initial.query);
  const [mode, setMode] = useState(initial.mode);
  const [revision, setRevision] = useState(0);
  const t = copy[lang];
  const current = workspaceSearchPath(initial.query, initial.mode, initial.page);
  const signIn = `${href("/account", lang)}?${new URLSearchParams({ next: href(current, lang) })}`;

  useEffect(() => {
    if (!initial.query && window.matchMedia("(pointer:fine)").matches) input.current?.focus();
  }, [initial.query]);

  return <div className="space-y-4">
    <p className="text-sm text-ink-soft">{t.hint}</p>
    <form className="glass grid items-end gap-3 rounded-xl p-4 sm:grid-cols-[minmax(0,1fr)_11rem_auto]"
      onSubmit={event => {
        event.preventDefault();
        const newPath = workspaceSearchPath(query.trim(), mode);
        if (current === newPath) setRevision(previous => previous + 1);
        else router.push(href(newPath, lang));
      }}>
      <label className="min-w-0 text-sm">{t.query}<input id="workspace-query" ref={input} className={field} maxLength={100} required
        value={query} onChange={event => setQuery(event.target.value)} autoComplete="off" spellCheck={false} enterKeyHint="search" /></label>
      <label className="text-sm">{t.type}<select className={field} value={mode} onChange={event => {
        const selected = workspaceSearchModes.find(value => value === event.target.value);
        if (selected) setMode(selected);
      }}>
        {workspaceSearchModes.map(value => <option value={value} key={value}>{t[value]}</option>)}
      </select></label>
      <button className="min-h-11 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-brand-ink disabled:opacity-50" disabled={!query.trim()}>{t.search}</button>
    </form>
    {session === null && <Link className={button} href={signIn}>{t.signedOut}</Link>}
    {initial.query && session === undefined && <p role="status" className="text-sm text-ink-soft">{t.loading}</p>}
    {initial.query && session && <SearchResults key={`${session.user.id}:${current}:${revision}`}
      lang={lang} initial={initial} token={session.access_token} />}
  </div>;
}

function SearchResults({ lang, initial, token }: { lang: Lang; initial: SearchPage; token: string }) {
  const t = copy[lang];
  const [data, setData] = useState<WorkspaceSearchResponse>();
  const [error, setError] = useState<SearchError>();
  const [revision, setRevision] = useState(0);
  const { query, mode, page } = initial;

  useEffect(() => {
    const controller = new AbortController();
    const qs = new URLSearchParams({ q: query, mode, page: String(page) });
    void fetch(`/api/workspace-search?${qs}`, { signal: controller.signal, cache: "no-store", headers: { Authorization: `Bearer ${token}` } })
      .then(async response => {
        const json = await response.json();
        if (controller.signal.aborted) return;
        if (response.ok) setData(json as WorkspaceSearchResponse);
        else setError(["invalid_address", "invalid_hash", "rate_limit"].includes(json.error) ? json.error : "unavailable");
      }).catch(() => { if (!controller.signal.aborted) setError("unavailable"); });
    return () => controller.abort();
  }, [query, mode, page, token, revision]);

  if (error) {
    const message = { invalid_address: t.invalidAddress, invalid_hash: t.invalidHash, rate_limit: t.rateLimit, unavailable: t.error }[error];
    return <div className="flex flex-wrap items-center gap-3">
      <p role="alert" className="text-sm text-warn">{message}</p>
      {error === "unavailable" && <button className={button} onClick={() => { setError(undefined); setRevision(value => value + 1); }}>{t.retry}</button>}
    </div>;
  }
  if (!data) return <p role="status" className="text-sm text-ink-soft">{t.loading}</p>;
  return <div className="space-y-4">
    <section className="glass rounded-xl px-4" aria-labelledby="workspace-search-results">
      <h2 id="workspace-search-results" className="pt-4 text-lg font-semibold">{t.results}</h2>
      {!data.results.length ? <p className="py-4 text-sm text-ink-soft">{t.empty}</p>
        : <ul className="divide-y divide-rule">{data.results.map(item =>
          <ResultRow key={`${item.kind}:${item.id}:${item.version}:${item.chain}`} item={item} search={data} lang={lang} />)}</ul>}
    </section>
    {(page > 0 || data.more) && <nav className="flex flex-wrap items-center gap-3" aria-label={t.results}>
      {page > 0 && <Link className={button} href={href(workspaceSearchPath(query, mode, page - 1), lang)}>{t.previous}</Link>}
      <span className="text-sm text-ink-soft">{t.page} {page + 1}</span>
      {data.more && <Link className={button} href={href(workspaceSearchPath(query, mode, page + 1), lang)}>{t.next}</Link>}
    </nav>}
    {data.kind !== "case" && <div className="flex flex-wrap gap-2">
      {data.kind === "address" ? <>
        <Link className={button} href={href("/address-history?" + new URLSearchParams({ address: data.query }), lang)}>
          {lang === "ru" ? "Где встречался адрес?" : "Find address mentions"}
        </Link>
        <Link className={button} href={href(`/analysis/wallet?${new URLSearchParams({ address: data.query })}`, lang)}>{t.checkAddress}</Link>
        <Link className={button} href={href(`/entities?${new URLSearchParams({ address: data.query })}`, lang)}>{t.labels}</Link>
      </> : <>
        <Link className={button} href={href(`/analysis/transaction?${transactionSearchQuery("tron", data.query)}`, lang)}>{t.analyzeTron}</Link>
        <Link className={button} href={href(`/analysis/transaction?${transactionSearchQuery("bitcoin", data.query)}`, lang)}>{t.analyzeBtc}</Link>
      </>}
    </div>}
  </div>;
}

function ResultRow({ item, search, lang }: { item: WorkspaceSearchResult; search: WorkspaceSearchResponse; lang: Lang }) {
  const t = copy[lang];
  const kind = t[item.kind];
  const label = item.title ?? kind;
  const details = [item.title ? kind : null, item.chain === "bitcoin" ? "BTC" : item.chain === "tron" ? "TRON" : null,
    item.version ? `${t.version} ${item.version}` : null, `${fmtDateTime(item.observed_at, lang)} UTC`].filter(Boolean).join(" · ");
  return <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-4">
    <div className="min-w-0 flex-1 basis-52">
      <p className="break-words text-sm font-medium">{label}</p>
      {item.subject && item.kind !== "case" && <p className="mt-1 break-all font-mono text-xs">{item.subject}</p>}
      <p className="mt-1 text-xs text-ink-soft">{details}</p>
    </div>
    <Link className={button} href={href(workspaceResultPath(item, search), lang)} aria-label={`${t.open} · ${label} · ${details}`}>{t.open}</Link>
  </li>;
}
