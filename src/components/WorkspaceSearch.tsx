"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Search } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import {
  workspaceResultPath, workspaceSearchPath,
  type WorkspaceSearchMode, type WorkspaceSearchResponse, type WorkspaceSearchResult,
} from "@/lib/analysis/workspace-search";
import { href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { transactionSearchQuery } from "@/lib/transactions/model";
import { ownerFetch } from "@/lib/api/client";
import { utcMinute } from "@/core/tasks/TaskList";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { MoreMenu } from "@/components/ui/MoreMenu";
import { SignInPrompt } from "@/components/ui/EmptyState";
import { motionAllowed } from "@/components/ui/Motion";
import { Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";
import { Skeleton } from "@/components/ui/Skeleton";
import { MOTION } from "@/lib/ui/motion";

const copy = {
  ru: {
    search: "Найти", query: "Адрес, хеш транзакции или название кейса",
    loading: "Ищем в сохранённых материалах…",
    invalidAddress: "Проверьте адрес основной сети TRON или Bitcoin.", invalidHash: "Введите хеш из 64 шестнадцатеричных символов.",
    error: "Не удалось выполнить поиск.",
    empty: "В сохранённых материалах совпадений нет.", retry: "Повторить", results: "Результаты",
    address: "Где встречался адрес", transaction: "Где встречалась транзакция",
    version: "версия", previous: "Назад", next: "Дальше", page: "Страница", more: "Ещё",
    groups: { report: "Отчёты", case: "Кейсы", task: "Задачи во «Входящих»", monitor: "На радаре", personal_list: "Личные списки", transaction: "Разборы транзакций" },
    mentions: "Все упоминания", labels: "Метки адреса", checkAddress: "Проверить адрес", analyzeTron: "Транзакция в TRON", analyzeBtc: "Транзакция в Bitcoin",
  },
  en: {
    search: "Search", query: "An address, a transaction hash or a case name",
    loading: "Searching saved records…",
    invalidAddress: "Enter a valid TRON or Bitcoin mainnet address.", invalidHash: "Enter a 64-character hexadecimal transaction hash.",
    error: "Could not complete the search.",
    empty: "No matches in your saved records.", retry: "Retry", results: "Results",
    address: "Where the address appears", transaction: "Where the transaction appears",
    version: "version", previous: "Previous", next: "Next", page: "Page", more: "More",
    groups: { report: "Reports", case: "Cases", task: "Inbox tasks", monitor: "On the radar", personal_list: "Personal lists", transaction: "Transaction analyses" },
    mentions: "All mentions", labels: "Address labels", checkAddress: "Check address", analyzeTron: "Transaction in TRON", analyzeBtc: "Transaction in Bitcoin",
  },
};

type SearchPage = { query: string; mode: WorkspaceSearchMode; page: number };
type SearchError = "invalid_address" | "invalid_hash" | "unavailable";

/**
 * «Поиск ⌘K» на тёмной капсуле. Свёрнут — ссылка на /search: Ctrl или ⌘ со щелчком открывают страницу поиска в новой вкладке.
 * Обычное нажатие и ⌘K (Ctrl+K) раскрывают ссылку в поле прямо в капсуле (motion.css, переход 8): Enter ищет на странице поиска,
 * Esc и уход фокуса сворачивают поле. На самой странице поиска фокус уходит в её поле — второго поля не появляется.
 * Поле растёт влево от своего места: ширина меняется сразу, а плашка из трёх частей, значок и подпись доезжают через transform.
 * Ширина поля — доля капсулы (26cqw, от 168 до 320 px): капсула в WorkspaceShell объявлена контейнером (@container).
 */
export function WorkspaceSearchLink({ lang }: { lang: Lang }) {
  const router = useRouter();
  const path = href("/search", lang);
  const ru = lang === "ru";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const link = useRef<HTMLAnchorElement>(null);
  /** Ширина до смены состояния: от неё растёт или к ней сжимается плашка. */
  const before = useRef<number>(undefined);
  /** Свернули клавишей Esc: фокус возвращается на ссылку. */
  const refocus = useRef(false);

  const toggle = useCallback((next: boolean) => {
    before.current = box.current?.getBoundingClientRect().width;
    // Кольцо фокуса вернётся, когда плашка доедет: иначе оно стояло бы на месте готового поля раньше самого поля.
    box.current?.removeAttribute("data-settled");
    setOpen(next);
  }, []);

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.defaultPrevented
        || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      const input = document.getElementById("workspace-query");
      if (input) input.focus();
      // Капсула видна (экран от 768 px) — раскрываем поле в ней; иначе, как раньше, открываем страницу поиска.
      else if (field.current) field.current.focus();
      else if (box.current?.offsetParent) toggle(true);
      else router.push(path);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [path, router, toggle]);

  useLayoutEffect(() => {
    const node = box.current, from = before.current;
    before.current = undefined;
    if (!node) return;
    if (open) field.current?.focus();
    else if (refocus.current) link.current?.focus();
    refocus.current = false;
    const to = node.getBoundingClientRect().width, shift = from === undefined ? 0 : to - from;
    if (from === undefined || !motionAllowed() || Math.abs(shift) < 1 || to <= 44) {
      node.setAttribute("data-settled", "");
      return;
    }
    const timing = { duration: MOTION.searchMs, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };
    // Левый край поля был правее (раскрытие) или левее (сворачивание) на shift: левый круг и значок едут оттуда, середина тянется.
    const slide = [{ transform: `translateX(${shift}px)` }, { transform: "none" }];
    node.querySelector("[data-search-cap]")?.animate(slide, timing).finished.then(() => node.setAttribute("data-settled", ""), () => {});
    node.querySelector("[data-search-icon]")?.animate(slide, timing);
    node.querySelector("[data-search-mid]")?.animate([{ transform: `scaleX(${(from - 44) / (to - 44)})` }, { transform: "none" }], timing);
    if (!open) node.querySelector("[data-search-plate]")?.animate([{ opacity: 1 }, { opacity: 0 }], timing);
    // Подпись едет вместе со значком и проявляется по дороге (у поля её обрезает край формы); клавиша справа только проявляется.
    node.querySelector("[data-search-text]")?.animate([{ opacity: 0, transform: `translateX(${shift}px)` }, { opacity: 1, transform: "none" }], timing);
    node.querySelector("[data-search-key]")?.animate([{ opacity: 0 }, { opacity: 1 }], { ...timing, delay: 80, fill: "backwards" });
  }, [open]);

  function click(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const input = document.getElementById("workspace-query");
    if (input) input.focus();
    else toggle(true);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = query.trim();
    if (!value) return;
    toggle(false);
    setQuery("");
    router.push(href(workspaceSearchPath(value, "auto"), lang));
  }

  return <div ref={box} className={`relative isolate h-11 shrink-0 rounded-full data-settled:has-[input:focus-visible]:outline-2 data-settled:has-[input:focus-visible]:outline-offset-2 data-settled:has-[input:focus-visible]:outline-accent ${open ? "w-[clamp(10.5rem,26cqw,20rem)]" : ""}`}>
    <span aria-hidden data-search-plate className={`absolute inset-0 -z-10 ${open ? "" : "opacity-0"}`}>
      <span data-search-cap className="wc-search-cap left-0" /><span data-search-mid className="wc-search-mid" /><span className="wc-search-cap right-0" />
    </span>
    {open ? <form role="search" aria-label={ru ? "Поиск по сохранённым материалам" : "Search saved records"} className="flex h-11 items-center gap-2 overflow-hidden rounded-full pr-2.5 pl-3.5"
      onSubmit={submit} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) toggle(false); }}>
      <Search aria-hidden data-search-icon className="size-4.5 shrink-0 text-on-nav" strokeWidth={1.75} />
      <input ref={field} data-search-text type="search" aria-label={copy[lang].query} placeholder={ru ? "Адрес, хеш, кейс" : "Address, hash, case"}
        value={query} onChange={event => setQuery(event.target.value)} maxLength={100} autoComplete="off" spellCheck={false} enterKeyHint="search"
        onKeyDown={event => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          refocus.current = true;
          toggle(false);
        }}
        className="h-11 min-w-0 flex-1 bg-transparent text-md font-semibold text-on-nav outline-none placeholder:text-nav-muted [&::-webkit-search-cancel-button]:hidden" />
      <kbd aria-hidden data-search-key className="hidden h-5.5 items-center rounded-[6px] bg-on-nav/12 px-1.5 font-mono text-xs font-medium text-on-nav lg:inline-flex">Esc</kbd>
    </form> : <Link ref={link} href={path} aria-keyshortcuts="Control+K Meta+K" onClick={click}
      className="inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full text-md font-semibold text-nav-muted transition-colors duration-150 hover:bg-nav-chip hover:text-on-nav md:pr-2.5 md:pl-3.5">
      <Search aria-hidden data-search-icon className="size-4.5" strokeWidth={1.75} />
      <span data-search-text className="max-md:sr-only">{ru ? "Поиск" : "Search"}</span>
      <kbd aria-hidden data-search-key className="hidden h-5.5 items-center rounded-[6px] bg-on-nav/12 px-1.5 font-mono text-xs font-medium text-on-nav lg:inline-flex">⌘K</kbd>
    </Link>}
  </div>;
}

export function WorkspaceSearch({ lang, url, publicKey, initial }: {
  lang: Lang; url: string; publicKey: string; initial: SearchPage;
}) {
  const session = useBrowserSession(url, publicKey);
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initial.query);
  const [revision, setRevision] = useState(0);
  const t = copy[lang];
  const current = workspaceSearchPath(initial.query, initial.mode, initial.page);

  useEffect(() => {
    if (!initial.query && window.matchMedia("(pointer:fine)").matches) input.current?.focus();
  }, [initial.query]);

  // One field: the route tells an address, a hash and a case name apart; a search typed here always asks for everything.
  return <div className="space-y-8">
    <form role="search" className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={event => {
      event.preventDefault();
      const newPath = workspaceSearchPath(query.trim(), "auto");
      if (current === newPath) setRevision(previous => previous + 1);
      else router.push(href(newPath, lang));
    }}>
      <div className="relative min-w-0 flex-1"><Field label={t.query} required>
        <Input id="workspace-query" ref={input} type="search" className="w-full pl-11" maxLength={100}
          value={query} onChange={event => setQuery(event.target.value)} autoComplete="off" spellCheck={false} enterKeyHint="search" />
      </Field>
        <Search aria-hidden className="pointer-events-none absolute bottom-3.75 left-4 size-4.5 text-ink-soft" strokeWidth={1.75} /></div>
      <Button type="submit" variant="primary" disabled={!query.trim()}>{t.search}</Button>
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
  if (!data) return <Skeleton label={t.loading} rows={3} />;
  // Results by what they are, in a fixed order; an address or a hash heads them with «where it appears» and its own actions.
  const groups = (["report", "case", "task", "monitor", "personal_list", "transaction"] as const)
    .map(kind => ({ kind, rows: data.results.filter(item => item.kind === kind) })).filter(group => group.rows.length);
  const heading = data.kind === "address" ? t.address : data.kind === "transaction" ? t.transaction : undefined;
  return <section aria-labelledby="workspace-search-results" className="wc-handoff-in space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h2 id="workspace-search-results" className={heading ? "type-h2" : "sr-only"}>{heading ?? t.results}</h2>
        {heading && <p className="type-mono mt-1 break-all text-ink-soft" translate="no">{data.query}</p>}
      </div>
      {data.kind === "address" ? <div className="flex flex-wrap items-center gap-2">
        <ButtonLink size="sm" href={href(`/analysis/wallet?${new URLSearchParams({ address: data.query })}`, lang)}>{t.checkAddress}</ButtonLink>
        <ButtonLink size="sm" href={href("/address-history?" + new URLSearchParams({ address: data.query }), lang)}>{t.mentions}</ButtonLink>
        <MoreMenu label={t.more}>
          <ButtonLink variant="quiet" size="sm" href={href(`/entities?${new URLSearchParams({ address: data.query })}`, lang)}>{t.labels}</ButtonLink>
        </MoreMenu>
      </div> : data.kind === "transaction" && <div className="flex flex-wrap gap-2">
        <ButtonLink size="sm" href={href(`/analysis/transaction?${transactionSearchQuery("tron", data.query)}`, lang)}>{t.analyzeTron}</ButtonLink>
        <ButtonLink size="sm" href={href(`/analysis/transaction?${transactionSearchQuery("bitcoin", data.query)}`, lang)}>{t.analyzeBtc}</ButtonLink>
      </div>}
    </div>
    {!groups.length ? <p className="text-sm text-ink-soft">{t.empty}</p>
      : <div className="grid items-start gap-4 lg:grid-cols-2">{groups.map(group => <Panel key={group.kind} as="section"
        title={t.groups[group.kind]} titleId={`found-${group.kind}`} aside={<span className="type-meta text-ink-soft">{group.rows.length}</span>}>
        <ul className="-my-1 divide-y divide-rule">{group.rows.map(item =>
          <ResultRow key={`${item.kind}:${item.id}:${item.version}:${item.chain}`} item={item} search={data} lang={lang} />)}</ul>
      </Panel>)}</div>}
    {(page > 0 || data.more) && <nav className="flex flex-wrap items-center gap-3" aria-label={t.results}>
      {page > 0 && <ButtonLink size="sm" href={href(workspaceSearchPath(query, mode, page - 1), lang)}>{t.previous}</ButtonLink>}
      <span className="text-sm text-ink-soft">{t.page} {page + 1}</span>
      {data.more && <ButtonLink size="sm" href={href(workspaceSearchPath(query, mode, page + 1), lang)}>{t.next}</ButtonLink>}
    </nav>}
  </section>;
}

/** One result as a row link: its name (or its time), then the chain, the version, the time and a subject other than the query. */
function ResultRow({ item, search, lang }: { item: WorkspaceSearchResult; search: WorkspaceSearchResponse; lang: Lang }) {
  const t = copy[lang];
  const when = utcMinute(item.observed_at, lang);
  const subject = item.subject && item.kind !== "case" && item.subject !== search.query ? item.subject : null;
  const details = [item.chain === "bitcoin" ? "Bitcoin" : item.chain === "tron" ? "TRON" : null, item.version ? `${t.version} ${item.version}` : null,
    item.title ? when : null].filter(Boolean).join(" · ");
  return <li>
    <Link href={href(workspaceResultPath(item, search), lang)} className="group flex min-h-11 items-center justify-between gap-3 py-3">
      <span className="min-w-0">
        <span className={`block wrap-anywhere group-hover:underline ${item.title ? "font-semibold" : "type-mono font-semibold"}`}>{item.title ?? when}</span>
        {subject && <span className="type-meta block break-all">{subject}</span>}
        {details && <span className="type-meta block text-ink-soft">{details}</span>}
      </span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-soft" />
    </Link>
  </li>;
}
