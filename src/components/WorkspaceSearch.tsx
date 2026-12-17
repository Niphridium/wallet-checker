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
import { ownerFetch } from "@/lib/api/client";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Field, Input, Select } from "@/components/ui/Field";
import { SignInPrompt } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";

const copy = {
  ru: {
    search: "Найти", hint: "Адрес TRON или Bitcoin, хеш транзакции или название кейса.",
    query: "Запрос", type: "Что искать", auto: "Всё", address: "Адрес", transaction: "Транзакция", case: "Кейс",
    loading: "Ищем в сохранённых материалах…",
    invalidAddress: "Проверьте адрес основной сети TRON или Bitcoin.", invalidHash: "Введите хеш из 64 шестнадцатеричных символов.",
    error: "Не удалось выполнить поиск.",
    empty: "В сохранённых материалах совпадений нет.", retry: "Повторить", open: "Открыть", results: "Результаты",
    version: "версия", previous: "Назад", next: "Дальше", page: "Страница",
    report: "Отчёт", task: "Задача во «Входящих»", monitor: "Адрес в радаре", personal_list: "Личный список",
    labels: "Метки адреса", checkAddress: "Проверить адрес", analyzeTron: "Транзакция в TRON", analyzeBtc: "Транзакция в Bitcoin",
  },
  en: {
    search: "Search", hint: "A TRON or Bitcoin address, a transaction hash or a case name.",
    query: "Search query", type: "Search in", auto: "Everything", address: "Address", transaction: "Transaction", case: "Case",
    loading: "Searching saved records…",
    invalidAddress: "Enter a valid TRON or Bitcoin mainnet address.", invalidHash: "Enter a 64-character hexadecimal transaction hash.",
    error: "Could not complete the search.",
    empty: "No matches in your saved records.", retry: "Retry", open: "Open", results: "Results",
    version: "version", previous: "Previous", next: "Next", page: "Page",
    report: "Report", task: "Inbox task", monitor: "Radar address", personal_list: "Personal list",
    labels: "Address labels", checkAddress: "Check address", analyzeTron: "Transaction in TRON", analyzeBtc: "Transaction in Bitcoin",
  },
};

type SearchPage = { query: string; mode: WorkspaceSearchMode; page: number };
type SearchError = "invalid_address" | "invalid_hash" | "unavailable";

/** «Поиск ⌘K» на тёмной капсуле (на телефоне — только значок): ссылка на /search; ⌘K или Ctrl+K открывает поиск с любой страницы рабочего места. */
export function WorkspaceSearchLink({ lang }: { lang: Lang }) {
  const router = useRouter();
  const path = href("/search", lang);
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
  return <Link href={path} aria-keyshortcuts="Control+K Meta+K"
    className="inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full text-md font-semibold text-nav-muted transition-colors duration-150 hover:bg-nav-chip hover:text-on-nav md:pr-2.5 md:pl-3.5">
    <Search aria-hidden className="size-4.5" strokeWidth={1.75} />
    <span className="max-md:sr-only">{lang === "ru" ? "Поиск" : "Search"}</span>
    <kbd aria-hidden className="hidden h-5.5 items-center rounded-[6px] bg-on-nav/12 px-1.5 font-mono text-xs font-medium text-on-nav lg:inline-flex">⌘K</kbd>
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

  useEffect(() => {
    if (!initial.query && window.matchMedia("(pointer:fine)").matches) input.current?.focus();
  }, [initial.query]);

  return <div className="space-y-4">
    <form role="search" className="grid items-end gap-3 rounded-md border border-rule bg-surface p-4 sm:grid-cols-[minmax(0,1fr)_11rem_auto]"
      onSubmit={event => {
        event.preventDefault();
        const newPath = workspaceSearchPath(query.trim(), mode);
        if (current === newPath) setRevision(previous => previous + 1);
        else router.push(href(newPath, lang));
      }}>
      <div className="min-w-0 sm:row-start-1"><Field label={t.query} required>
        <Input id="workspace-query" ref={input} type="search" className="w-full" maxLength={100}
          value={query} onChange={event => setQuery(event.target.value)} autoComplete="off" spellCheck={false} enterKeyHint="search" />
      </Field></div>
      <div className="sm:row-start-1"><Field label={t.type}>
        <Select className="w-full" value={mode} onChange={event => {
          const selected = workspaceSearchModes.find(value => value === event.target.value);
          if (selected) setMode(selected);
        }}>
          {workspaceSearchModes.map(value => <option value={value} key={value}>{t[value]}</option>)}
        </Select>
      </Field></div>
      <Button type="submit" variant="primary" className="sm:row-start-1" disabled={!query.trim()}>{t.search}</Button>
      <p className="text-sm text-ink-mute sm:col-span-3">{t.hint}</p>
    </form>
    {session === null && <SignInPrompt lang={lang} next={current} what={lang === "ru" ? "Поиск" : "Search"} />}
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
    void ownerFetch(`/api/workspace-search?${qs}`, token, { signal: controller.signal })
      .then(async response => {
        const json = await response.json();
        if (controller.signal.aborted) return;
        if (response.ok) setData(json as WorkspaceSearchResponse);
        else setError(["invalid_address", "invalid_hash"].includes(json.error) ? json.error : "unavailable");
      }).catch(() => { if (!controller.signal.aborted) setError("unavailable"); });
    return () => controller.abort();
  }, [query, mode, page, token, revision]);

  if (error) {
    const message = { invalid_address: t.invalidAddress, invalid_hash: t.invalidHash, unavailable: t.error }[error];
    return <Notice kind={error === "unavailable" ? "error" : "warn"} live
      action={error === "unavailable" && <Button size="sm" onClick={() => { setError(undefined); setRevision(value => value + 1); }}>{t.retry}</Button>}>
      {message}
    </Notice>;
  }
  if (!data) return <p role="status" className="text-sm text-ink-soft">{t.loading}</p>;
  return <div className="space-y-4">
    <section className="rounded-md border border-rule bg-surface px-4" aria-labelledby="workspace-search-results">
      <h2 id="workspace-search-results" className="pt-4 text-lg font-semibold">{t.results}</h2>
      {!data.results.length ? <p className="py-4 text-sm text-ink-soft">{t.empty}</p>
        : <ul className="divide-y divide-rule">{data.results.map(item =>
          <ResultRow key={`${item.kind}:${item.id}:${item.version}:${item.chain}`} item={item} search={data} lang={lang} />)}</ul>}
    </section>
    {(page > 0 || data.more) && <nav className="flex flex-wrap items-center gap-3" aria-label={t.results}>
      {page > 0 && <ButtonLink size="sm" href={href(workspaceSearchPath(query, mode, page - 1), lang)}>{t.previous}</ButtonLink>}
      <span className="text-sm text-ink-soft">{t.page} {page + 1}</span>
      {data.more && <ButtonLink size="sm" href={href(workspaceSearchPath(query, mode, page + 1), lang)}>{t.next}</ButtonLink>}
    </nav>}
    {data.kind !== "case" && <div className="flex flex-wrap gap-2">
      {data.kind === "address" ? <>
        <ButtonLink size="sm" href={href("/address-history?" + new URLSearchParams({ address: data.query }), lang)}>
          {lang === "ru" ? "Где встречался адрес" : "Where the address appears"}
        </ButtonLink>
        <ButtonLink size="sm" href={href(`/analysis/wallet?${new URLSearchParams({ address: data.query })}`, lang)}>{t.checkAddress}</ButtonLink>
        <ButtonLink size="sm" href={href(`/entities?${new URLSearchParams({ address: data.query })}`, lang)}>{t.labels}</ButtonLink>
      </> : <>
        <ButtonLink size="sm" href={href(`/analysis/transaction?${transactionSearchQuery("tron", data.query)}`, lang)}>{t.analyzeTron}</ButtonLink>
        <ButtonLink size="sm" href={href(`/analysis/transaction?${transactionSearchQuery("bitcoin", data.query)}`, lang)}>{t.analyzeBtc}</ButtonLink>
      </>}
    </div>}
  </div>;
}

function ResultRow({ item, search, lang }: { item: WorkspaceSearchResult; search: WorkspaceSearchResponse; lang: Lang }) {
  const t = copy[lang];
  const kind = t[item.kind];
  const label = item.title ?? kind;
  const details = [item.title ? kind : null, item.chain === "bitcoin" ? "Bitcoin" : item.chain === "tron" ? "TRON" : null,
    item.version ? `${t.version} ${item.version}` : null, `${fmtDateTime(item.observed_at, lang)} UTC`].filter(Boolean).join(" · ");
  return <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-4">
    <div className="min-w-0 flex-1 basis-52">
      <p className="break-words text-sm font-medium">{label}</p>
      {item.subject && item.kind !== "case" && <p className="mt-1 break-all font-mono text-xs">{item.subject}</p>}
      <p className="mt-1 text-xs text-ink-soft">{details}</p>
    </div>
    <ButtonLink size="sm" href={href(workspaceResultPath(item, search), lang)} aria-label={`${t.open} · ${label} · ${details}`}>{t.open}</ButtonLink>
  </li>;
}
