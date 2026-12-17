"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { historyPath, readHistoryLocation, type HistorySearch, historyKinds, historyPageSizes, historyPeriods, transactionFilters, walletFilters, type HistoryEntry, type HistoryKind } from "@/lib/analysis/history";
import { fmtDateTime, getDict, href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { chainLabel } from "@/lib/chains/chain";
import { ownerFetch } from "@/lib/api/client";
import { Badge, RiskBadge, StatusBadge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Field, Input, Select } from "@/components/ui/Field";
import { EmptyState, SignInPrompt } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";
import { Tabs } from "@/components/ui/Tabs";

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

  function filterLabel(value: string) {
    return value in labels ? labels[value as keyof typeof labels][ru ? 0 : 1] : level[value as keyof typeof level];
  }
  return <div className="space-y-6">
    <Panel as="section" title={ru ? "Найти в истории" : "Search the history"} titleId="history-search" aside={<ButtonLink size="sm"
      href={href(kind === "wallet" ? "/analysis/wallet" : "/analysis/transaction", lang)}>
      {kind === "wallet" ? (ru ? "Проверить адрес" : "Check an address") : (ru ? "Проверить транзакцию" : "Check a transaction")}
    </ButtonLink>}>
      {/* What the history holds — wallets or transactions — is a choice of the search, not a third menu. */}
      <div className="mb-4"><Tabs label={ru ? "Разделы истории" : "History types"} current={kind} items={historyKinds.map(tab => ({ id: tab,
        label: tab === "wallet" ? (ru ? "Кошельки" : "Wallets") : (ru ? "Транзакции" : "Transactions"), href: href(`/analysis/history?kind=${tab}`, lang) }))} /></div>
      <form className="grid items-end gap-4 sm:grid-cols-3 xl:grid-cols-[minmax(0,1fr)_11rem_13rem_13rem_auto]"
        onSubmit={event => { event.preventDefault(); navigate({ ...filters, page: 0, size: search.size }); }}>
        <div className="min-w-0 sm:col-span-3 xl:col-span-1">
          <Field label={kind === "wallet" ? (ru ? "Адрес или название кейса" : "Address or case title") : (ru ? "Хеш транзакции" : "Transaction hash")}>
            <Input className="w-full" mono={kind === "transaction"} value={filters.q} maxLength={100} autoComplete="off" spellCheck={false} onChange={event => setFilters({ ...filters, q: event.target.value })} />
          </Field>
        </div>
        <Field label={ru ? "Сеть" : "Network"}>
          <Select className="w-full" value={filters.chain} onChange={event => setFilters({ ...filters, chain: event.target.value })}>
            <option value="all">{ru ? "Все сети" : "All networks"}</option>
            <option value="tron">TRON</option><option value="bitcoin">Bitcoin</option>
          </Select>
        </Field>
        <Field label={kind === "wallet" ? (ru ? "Риск или статус" : "Risk or status") : (ru ? "Статус" : "Status")}>
          <Select className="w-full" value={filters.filter} onChange={event => setFilters({ ...filters, filter: event.target.value })}>
            <option value="all">{ru ? "Все" : "All"}</option>
            {(kind === "wallet" ? walletFilters : transactionFilters).map(value => <option value={value} key={value}>{filterLabel(value)}</option>)}
          </Select>
        </Field>
        <Field label={ru ? "Период" : "Period"}>
          <Select className="w-full" value={filters.period} onChange={event => setFilters({ ...filters, period: event.target.value })}>
            {historyPeriods.map(period => <option key={period} value={period}>{period === "all"
              ? (ru ? "За всё время" : "All time") : (ru ? `Последние ${period} дней` : `Last ${period} days`)}</option>)}
          </Select>
        </Field>
        <Button type="submit" variant="primary" className="sm:col-span-3 xl:col-span-1" disabled={loading && !filtersChanged}>{ru ? "Найти" : "Search"}</Button>
      </form>
      {filtered && <Link className="link mt-2 inline-flex min-h-11 items-center text-sm font-semibold" href={href(`/analysis/history?kind=${kind}`, lang)}>
        {ru ? "Сбросить фильтры" : "Clear filters"}
      </Link>}
    </Panel>
    {loading && <p role="status" className="text-ink-soft">{ru ? "Загружаем историю…" : "Loading history…"}</p>}
    {!loading && !data && <Notice kind="error" live title={ru ? "История не загрузилась" : "History did not load"}>
      {ru ? "Сохранённые проверки не изменились. Повторите поиск." : "Your saved checks are unchanged. Try searching again."}
    </Notice>}
    {data && !data.entries.length && <EmptyState title={ru ? "Записей нет" : "No entries"}
      text={search.page > 0 ? (ru ? "На этой странице записей нет." : "There are no entries on this page.")
        : filtered ? (ru ? "По этим условиям записей нет. Измените условия или сбросьте фильтры." : "No entries match these filters. Change them or clear the filters.")
        : (ru ? "Здесь появятся ваши сохранённые проверки." : "Your saved checks will appear here.")} />}
    {data && data.entries.length > 0 && <Panel as="section" title={`${ru ? "Найдено" : "Found"} · ${data.total}`} titleId="history-found"
      aside={<label className="flex items-center gap-2 text-sm text-ink-soft">{ru ? "На странице" : "Per page"}
        <Select value={search.size} onChange={event => navigate({ ...search, page: 0, size: event.target.value })}>
          {historyPageSizes.map(size => <option key={size} value={size}>{size}</option>)}
        </Select>
      </label>}>
      <ul className="divide-y divide-rule">
        {data.entries.map(entry => {
          const destination = (entry.kind === "deep" || entry.kind === "stopped") && entry.case_id
            ? `/cases/${entry.case_id}?version=${entry.version}#deep-check-${encodeURIComponent(entry.id)}`
            : entry.kind === "transaction" ? `/analysis/transaction?saved=${entry.id}` : `/risk-reports?report=${entry.id}`;
          return <li key={`${entry.kind}:${entry.case_id ?? ""}:${entry.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
            <div className="min-w-0 flex-1 basis-64 space-y-1">
              <p className="font-mono text-sm break-all" translate="no">{entry.subject}</p>
              <p className="type-meta text-ink-soft">
                {chainLabel(entry.chain)} · {fmtDateTime(entry.observed_at, lang)} UTC
                {entry.complete === false && (ru ? " · частичный результат" : " · partial result")}
              </p>
              {entry.case_id && <p className="type-small text-ink-soft break-words">{ru ? "Глубокая проверка" : "Deep check"} · {entry.title} · {ru ? "версия" : "version"} {entry.version}</p>}
            </div>
            <div className="flex items-center gap-3">
              <Rating entry={entry} lang={lang} label={filterLabel} />
              <ButtonLink variant="quiet" size="sm" href={href(destination, lang)}>{ru ? "Открыть ›" : "Open ›"}</ButtonLink>
            </div>
          </li>;
        })}
      </ul>
      {(search.page > 0 || data.more) && <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button size="sm" disabled={search.page === 0} onClick={() => navigate({ ...search, page: search.page - 1 })}>{ru ? "Назад" : "Previous"}</Button>
        <span className="type-meta text-ink-soft">{ru ? "Страница" : "Page"} {search.page + 1}</span>
        <Button size="sm" disabled={!data.more} onClick={() => navigate({ ...search, page: search.page + 1 })}>{ru ? "Далее" : "Next"}</Button>
      </div>}
    </Panel>}
  </div>;
}

/** The result of a past check in a pill: the risk with its score, or the state of a transaction or of a stopped collection. */
function Rating({ entry, lang, label }: { entry: HistoryEntry; lang: Lang; label: (value: string) => string }) {
  if (entry.status === "confirmed") return <StatusBadge status="ok">{label(entry.status)}</StatusBadge>;
  if (entry.status) return <Badge tone={entry.status === "failed" ? "danger" : entry.status === "pending" ? "warn" : "neutral"}>{label(entry.status)}</Badge>;
  if (!entry.level || entry.score === null) return <RiskBadge level="unknown" lang={lang} size="sm" />;
  return <span className="inline-flex items-center gap-2"><RiskBadge level={entry.level} lang={lang} size="sm" /><span className="font-bold tabular-nums">{entry.score}</span></span>;
}
