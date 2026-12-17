"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { historyPath, readHistoryLocation, type HistorySearch, historyKinds, historyPageSizes, historyPeriods, transactionFilters, walletFilters, type HistoryEntry, type HistoryKind } from "@/lib/analysis/history";
import { fmtDateTime, getDict, href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { chainLabel } from "@/lib/chains/chain";
import { ownerFetch } from "@/lib/api/client";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Field, Input, Select } from "@/components/ui/Field";
import { EmptyState, SignInPrompt } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";

const labels = {
  confirmed: ["Подтверждена", "Confirmed"], pending: ["Ожидает подтверждения", "Awaiting confirmation"],
  failed: ["Ошибка исполнения", "Execution failed"], unknown: ["Исполнение не подтверждено", "Execution not verified"],
  stopped: ["Сбор остановлен", "Collection stopped"],
  insufficient: ["Недостаточно данных", "Insufficient data"],
};

export function AnalysisHistory({ lang, url, publicKey }: { lang: Lang; url: string; publicKey: string }) {
  const ru = lang === "ru";
  const session = useBrowserSession(url, publicKey);
  const { kind, search } = readHistoryLocation(useSearchParams());
  const path = historyPath(kind, search);
  if (session === undefined) return <p role="status" className="text-sm text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    return <SignInPrompt lang={lang} next={path} what={ru ? "История проверок" : "Check history"} />;
  }
  return <HistoryList key={session.user.id + path} kind={kind} lang={lang} token={session.access_token} initial={search} />;
}

type Results = { entries: HistoryEntry[]; more: boolean; total: number };

function HistoryList({ kind, lang, token, initial }: { kind: HistoryKind; lang: Lang; token: string; initial: HistorySearch }) {
  const ru = lang === "ru";
  const level = getDict(lang).level;
  const [filters, setFilters] = useState({ q: initial.q, chain: initial.chain, filter: initial.filter, period: initial.period });
  const [search, setSearch] = useState(initial);
  function navigate(next: HistorySearch) {
    if (historyPath(kind, next) === historyPath(kind, search)) setSearch({ ...next });
    else window.history.pushState(null, "", href(historyPath(kind, next), lang));
  }
  const [response, setResponse] = useState<{ search: typeof search; data?: Results }>();
  const filtersChanged = Object.keys(filters).some(key => filters[key as keyof typeof filters] !== search[key as keyof typeof filters]);
  const loading = response?.search !== search;
  const data = loading ? undefined : response?.data;
  const filtered = Boolean(search.q || search.chain !== "all" || search.filter !== "all" || search.period !== "all");

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ ...search, kind, page: String(search.page) });
    void ownerFetch(`/api/analysis-history?${query}`, token, { signal: controller.signal }).then(async reply => {
      if (!reply.ok) throw new Error("History unavailable");
      const data: Results = await reply.json();
      if (!controller.signal.aborted) setResponse({ search, data });
    }).catch(() => { if (!controller.signal.aborted) setResponse({ search }); });
    return () => controller.abort();
  }, [search, kind, token]);

  function filterLabel(value: typeof walletFilters[number] | typeof transactionFilters[number]) {
    return value in labels ? labels[value as keyof typeof labels][ru ? 0 : 1] : level[value as keyof typeof level];
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <nav className="flex flex-wrap gap-2" aria-label={ru ? "Разделы истории" : "History types"}>
        {historyKinds.map(tab => <ButtonLink size="sm" className="aria-[current=page]:border-brand aria-[current=page]:text-brand" key={tab}
          href={href(`/analysis/history?kind=${tab}`, lang)} aria-current={tab === kind ? "page" : undefined}>
          {tab === "wallet" ? (ru ? "Кошельки" : "Wallets") : (ru ? "Транзакции" : "Transactions")}
        </ButtonLink>)}
      </nav>
      <ButtonLink size="sm" href={href(`/analysis/${kind}`, lang)}>
        {kind === "wallet" ? (ru ? "Проверить адрес" : "Check an address") : (ru ? "Проверить транзакцию" : "Check a transaction")}
      </ButtonLink>
    </div>
    <form className="rounded-md border border-rule bg-surface grid grid-cols-2 items-end gap-3 p-4 xl:grid-cols-[minmax(0,1fr)_auto_auto_auto_auto]"
      onSubmit={event => { event.preventDefault(); navigate({ ...filters, page: 0, size: search.size }); }}>
      <div className="col-span-2 min-w-0 xl:col-span-1">
        <Field label={kind === "wallet" ? (ru ? "Адрес или название кейса" : "Address or case title") : (ru ? "Хеш транзакции" : "Transaction hash")}>
          <Input className="w-full" value={filters.q} maxLength={100} autoComplete="off" spellCheck={false} onChange={event => setFilters({ ...filters, q: event.target.value })} />
        </Field>
      </div>
      <div className="min-w-0">
        <Field label={ru ? "Сеть" : "Network"}>
          <Select className="w-full" value={filters.chain} onChange={event => setFilters({ ...filters, chain: event.target.value })}>
            <option value="all">{ru ? "Все сети" : "All networks"}</option>
            <option value="tron">TRON</option><option value="bitcoin">Bitcoin</option>
          </Select>
        </Field>
      </div>
      <div className="min-w-0">
        <Field label={kind === "wallet" ? (ru ? "Риск или статус" : "Risk or status") : (ru ? "Статус" : "Status")}>
          <Select className="w-full" value={filters.filter} onChange={event => setFilters({ ...filters, filter: event.target.value })}>
            <option value="all">{ru ? "Все" : "All"}</option>
            {(kind === "wallet" ? walletFilters : transactionFilters).map(value => <option value={value} key={value}>{filterLabel(value)}</option>)}
          </Select>
        </Field>
      </div>
      <div className="min-w-0">
        <Field label={ru ? "Период" : "Period"}>
          <Select className="w-full" value={filters.period} onChange={event => setFilters({ ...filters, period: event.target.value })}>
            {historyPeriods.map(period => <option key={period} value={period}>{period === "all"
              ? (ru ? "За всё время" : "All time") : (ru ? `Последние ${period} дней` : `Last ${period} days`)}</option>)}
          </Select>
        </Field>
      </div>
      <Button type="submit" size="sm" disabled={loading && !filtersChanged}>{ru ? "Найти" : "Search"}</Button>
    </form>
    {loading && <p role="status" className="text-sm text-ink-soft">{ru ? "Загружаем историю…" : "Loading history…"}</p>}
    {!loading && !data && <Notice kind="error" live title={ru ? "История не загрузилась" : "History did not load"}>
      {ru ? "Сохранённые проверки не изменились. Повторите поиск." : "Your saved checks are unchanged. Try searching again."}
    </Notice>}
    {data && !data.entries.length && <EmptyState title={ru ? "Записей нет" : "No entries"}
      text={search.page > 0 ? (ru ? "На этой странице записей нет." : "There are no entries on this page.")
        : filtered ? (ru ? "По этим условиям записей нет. Измените условия или сбросьте фильтры." : "No entries match these filters. Change them or clear the filters.")
        : (ru ? "Здесь появятся ваши сохранённые проверки." : "Your saved checks will appear here.")} />}
    {filtered && <Link className="link inline-flex min-h-11 items-center text-sm" href={href(`/analysis/history?kind=${kind}`, lang)}>
      {ru ? "Сбросить фильтры" : "Clear filters"}
    </Link>}
    {data && data.entries.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink-soft">
      <span>{ru ? "Найдено" : "Found"} · {data.total}</span>
      <label className="flex items-center gap-2">{ru ? "На странице" : "Per page"}
        <Select value={search.size} onChange={event => navigate({ ...search, page: 0, size: event.target.value })}>
          {historyPageSizes.map(size => <option key={size} value={size}>{size}</option>)}
        </Select>
      </label>
    </div>}
    {data && data.entries.length > 0 && <ul className="rounded-md border border-rule bg-surface divide-y divide-rule px-4">
      {data.entries.map(entry => {
        const destination = (entry.kind === "deep" || entry.kind === "stopped") && entry.case_id
          ? `/cases/${entry.case_id}?version=${entry.version}#deep-check-${encodeURIComponent(entry.id)}`
          : entry.kind === "transaction" ? `/analysis/transaction?saved=${entry.id}` : `/risk-reports?report=${entry.id}`;
        const rating = entry.status ? filterLabel(entry.status)
          : entry.level && entry.score !== null ? `${level[entry.level]} · ${entry.score}/100` : filterLabel("insufficient");
        return <li key={`${entry.kind}:${entry.case_id ?? ""}:${entry.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-4">
          <div className="min-w-0 flex-1 basis-64">
            <p className="break-all font-mono text-sm">{entry.subject}</p>
            <p className="mt-1 text-xs text-ink-soft">
              {chainLabel(entry.chain)} · {fmtDateTime(entry.observed_at, lang)} UTC · {rating}
              {entry.complete === false && (ru ? " · Частичный результат" : " · Partial result")}
            </p>
            {entry.case_id && <p className="mt-1 break-words text-xs text-ink-soft">{ru ? "Глубокая проверка" : "Deep check"} · {entry.title} · {ru ? "версия" : "version"} {entry.version}</p>}
          </div>
          <ButtonLink size="sm" href={href(destination, lang)}>{ru ? "Открыть" : "Open"}</ButtonLink>
        </li>;
      })}
    </ul>}
    {data && (search.page > 0 || data.more) && <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" disabled={search.page === 0} onClick={() => navigate({ ...search, page: search.page - 1 })}>{ru ? "Назад" : "Previous"}</Button>
      <span className="text-sm text-ink-soft">{ru ? "Страница" : "Page"} {search.page + 1}</span>
      <Button size="sm" disabled={!data.more} onClick={() => navigate({ ...search, page: search.page + 1 })}>{ru ? "Далее" : "Next"}</Button>
    </div>}
  </div>;
}
