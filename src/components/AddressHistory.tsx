"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { transactionUrl } from "@/lib/risk/evidence";
import type { Chain } from "@/lib/risk/types";
import { requestNamedList } from "@/lib/lists/client";
import { personalCategoryLabel } from "@/lib/lists/model";
import { namedWalletPath, type WalletMembership, type NamedList } from "@/lib/lists/named";
import { useBrowserSession } from "@/lib/storage/use-session";
import { chainLabel } from "@/lib/chains/chain";
import { ownerFetch } from "@/lib/api/client";
import { LEGACY_STATUS_LABELS, legacyLines, type LegacyAlert } from "@/core/tasks/legacy";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SignInPrompt } from "@/components/ui/EmptyState";
import { Field, Input } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";

const sources = {
  report: { ru: "Отчёт", en: "Report" }, case: { ru: "Кейс", en: "Case" },
  personal_list: { ru: "Личный список", en: "Personal list" },
};
const roles = {
  checked: { ru: "Проверяемый адрес", en: "Checked address" },
  counterparty: { ru: "Контрагент", en: "Counterparty" },
  graph_node: { ru: "Узел графа", en: "Graph node" },
  path_node: { ru: "Узел сохранённого пути", en: "Saved path node" },
  monitored: { ru: "Отслеживаемый адрес", en: "Monitored address" },
  annotation_sender: { ru: "Отправитель в заметке к переводу", en: "Sender in a transfer note" },
  annotation_recipient: { ru: "Получатель в заметке к переводу", en: "Recipient in a transfer note" },
  listed: { ru: "Запись списка", en: "List entry" },
};
/** The kind of place in a pill: a report blue, a case lilac, a list sun — the colours of the sources on «Сегодня». */
const SOURCE_TONE = { report: "blue", case: "lilac", personal_list: "sun" } as const;
/** The kind of a named list by its word and colour: blocked, trusted or the owner's own. */
const LIST_TONE = { blacklist: "danger", trusted: "safe", custom: "neutral" } as const;
type Mention = {
  source_type: keyof typeof sources; source_id: string; version: number; role: keyof typeof roles; tx_id: string; seen_at: string; annotation_ids?: string[] | null;
};
type Results = { address: string; chain: Chain; mentions: Mention[]; more: boolean };

function sourceHref(item: Mention, lang: Lang) {
  switch (item.source_type) {
    case "report": return `${href("/account", lang)}?report=${item.source_id}#saved-report`;
    case "case": return `${href(`/cases/${item.source_id}`, lang)}?version=${item.version}`;
    case "personal_list": return `${href("/lists", lang)}?entry=${encodeURIComponent(item.source_id)}`;
  }
}

export function AddressHistory({ url, publicKey, lang }: { url: string; publicKey: string; lang: Lang }) {
  const raw = useSearchParams().get("address") ?? "";
  const initial = raw.length <= 100 ? raw.trim() : "";
  const session = useBrowserSession(url, publicKey);
  if (session === undefined) return <p role="status">{lang === "ru" ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) return <SignInPrompt lang={lang} next={"/address-history?" + new URLSearchParams({ address: initial })}
    what={lang === "ru" ? "Где встречался адрес" : "Where an address appears"} />;
  return <HistorySearch key={session.user.id + ":" + initial} initial={initial} token={session.access_token} lang={lang} />;
}

function HistorySearch({ initial, token, lang }: { initial: string; token: string; lang: Lang }) {
  const ru = lang === "ru";
  const [input, setInput] = useState(initial);
  const [query, setQuery] = useState(initial ? { address: initial, next: 0 } : undefined);
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<Results>();
  const [message, setMessage] = useState("");

  function search(address: string, next: number) {
    if (!address.trim()) return;
    setQuery({ address: address.trim(), next });
    setMessage("");
    setResult(undefined);
  }
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const { signal } = controller;
    const params = new URLSearchParams({ address: query.address, page: String(query.next) });
    void ownerFetch("/api/address-history?" + params, token, { signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (!signal.aborted) { setResult(data); setPage(query.next); setMessage(""); }
    }).catch(error => {
      if (!signal.aborted) setMessage(error instanceof Error && error.message === "invalid_address"
        ? (ru ? "Укажите адрес основной сети TRON или Bitcoin." : "Enter a valid TRON or Bitcoin mainnet address.")
        : (ru ? "Поиск сейчас недоступен." : "Address history is currently unavailable."));
    });
    return () => controller.abort();
  }, [query, token, ru]);
  const waiting = Boolean(query && !result && !message);

  return <div className="space-y-5">
    <form className="space-y-4 rounded-card border border-rule bg-surface p-5 shadow-card sm:p-6" onSubmit={event => { event.preventDefault(); void search(input, 0); }}>
      <Field label={ru ? "Адрес TRON или Bitcoin" : "TRON or Bitcoin address"} required>
        <Input mono className="w-full" value={input} maxLength={100} autoComplete="off" spellCheck={false} onChange={event => setInput(event.target.value)} />
      </Field>
      <Button type="submit" variant="primary" className="max-sm:w-full" loading={waiting} loadingLabel={ru ? "Ищем…" : "Searching…"} disabled={!input.trim()}>{ru ? "Найти упоминания" : "Find mentions"}</Button>
    </form>
    {waiting && <p role="status" className="text-ink-soft">{ru ? "Ищем в сохранённых материалах…" : "Searching saved records…"}</p>}
    {message && <Notice kind="warn" live>{message}</Notice>}
    {result && <section aria-labelledby="address-mentions" className="space-y-3 rounded-card border border-rule bg-surface p-5 shadow-card sm:p-6">
      <div>
        <h2 id="address-mentions" className="type-h2">{ru ? "Упоминания" : "Mentions"}</h2>
        <p className="type-meta mt-1 break-all text-ink-soft" translate="no">{chainLabel(result.chain)} · {result.address}</p>
      </div>
      {!result.mentions.length && <p className="text-sm text-ink-soft">{ru ? "В отчётах, кейсах и основном списке совпадений нет." : "No matches in reports, cases or the default list."}</p>}
      <ul className="divide-y divide-rule">
        {result.mentions.map(item => <li key={JSON.stringify(item)} className="space-y-1 py-3 text-sm">
          <a className="link inline-flex min-h-11 items-center font-semibold" href={sourceHref(item, lang) + (item.source_type === "case"
            ? "&address=" + encodeURIComponent(result.address) + "#case-graph" : "")}>
            {sources[item.source_type][lang]}{item.version ? ` · ${ru ? "версия" : "version"} ${item.version}` : ""}
          </a>
          <p className="flex flex-wrap items-center gap-2"><Badge tone={SOURCE_TONE[item.source_type]}>{roles[item.role][lang]}</Badge>
            <span className="type-meta text-ink-soft">{fmtDateTime(item.seen_at, lang)} UTC</span></p>
          {item.source_type === "case" && item.annotation_ids?.map((id, i, ids) => <a key={id}
            className="link flex min-h-11 items-center" href={sourceHref(item, lang) + "&node=" + encodeURIComponent("annotation:" + id) + "#case-graph"}>
            {ru ? "Открыть заметку" : "Open note"}{ids.length > 1 ? ` ${i + 1}` : ""}
          </a>)}
          {item.tx_id && <a className="link inline-flex min-h-11 items-center break-all font-mono" target="_blank" rel="noreferrer"
            href={transactionUrl({ txId: item.tx_id, asset: result.chain === "bitcoin" ? "BTC" : "USDT" })}>{item.tx_id}</a>}
        </li>)}
      </ul>
      {(page > 0 || result.more) && <div className="mt-3 flex gap-2">
        <Button size="sm" disabled={waiting || page === 0} onClick={() => void search(result.address, page - 1)}>{ru ? "Назад" : "Previous"}</Button>
        <Button size="sm" disabled={waiting || !result.more} onClick={() => void search(result.address, page + 1)}>{ru ? "Дальше" : "Next"}</Button>
      </div>}
    </section>}
    {result && <ListMentions key={result.address} address={result.address} lang={lang} token={token} />}
    {result && <TransactionMentions key={result.address} address={result.address} lang={lang} token={token} />}
    {result && <LegacyMentions key={result.address} address={result.address} lang={lang} token={token} />}
  </div>;
}

const transactionRoles = {
  input: { ru: "Вход BTC", en: "BTC input" }, output: { ru: "Выход BTC", en: "BTC output" },
  sender: { ru: "Отправитель", en: "Sender" }, recipient: { ru: "Получатель", en: "Recipient" },
};
type TransactionHits = {
  transactions: { id: string; hash: string; at: string; roles: (keyof typeof transactionRoles)[] }[];
  more: boolean;
};

function TransactionMentions({ address, token, lang }: { address: string; token: string; lang: Lang }) {
  const ru = lang === "ru";
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<TransactionHits | null>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const params = new URLSearchParams({ source: "transactions", address, page: String(page) });
    void ownerFetch("/api/address-history?" + params, token, { signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!signal.aborted) setData(result);
      }).catch(() => { if (!signal.aborted) setData(null); });
    return () => controller.abort();
  }, [address, token, page, revision]);
  const title = ru ? "Сохранённые транзакции" : "Saved transactions";
  return <section className="space-y-3 rounded-card border border-rule bg-surface p-5 shadow-card sm:p-6 text-sm" aria-label={title}>
    <h2 className="type-h2">{title}</h2>
    {data === undefined ? <p role="status">{ru ? "Ищем переводы…" : "Finding transfers…"}</p>
      : data === null ? <Notice kind="error" live action={<Button size="sm" onClick={() => { setData(undefined); setRevision(n => n + 1); }}>{ru ? "Повторить" : "Retry"}</Button>}>
        {ru ? "Поиск транзакций недоступен." : "Transaction search unavailable."}</Notice>
      : <>
        {!data.transactions.length && <p>{ru ? "Совпадений в транзакциях нет." : "No matching transactions."}</p>}
        <ul className="divide-y divide-rule">{data.transactions.map(item => <li key={item.id} className="py-2">
          <a className="link inline-flex min-h-11 items-center break-all font-mono" href={href("/analysis/transaction?saved=" + item.id, lang)}>{item.hash}</a>
          <p className="type-small text-ink-soft">{item.roles.map(role => transactionRoles[role][lang]).join(" · ")} · {ru ? "Отчёт от" : "Report of"} {fmtDateTime(item.at, lang)} UTC</p>
        </li>)}</ul>
        {(page > 0 || data.more) && <div className="flex gap-2">
          <Button size="sm" disabled={!page} onClick={() => { setData(undefined); setPage(page - 1); }}>{ru ? "Назад" : "Previous"}</Button>
          <Button size="sm" disabled={!data.more} onClick={() => { setData(undefined); setPage(page + 1); }}>{ru ? "Дальше" : "Next"}</Button>
        </div>}
      </>}
  </section>;
}

/**
 * Radar signals from before the move that became no task (no rise of risk, ADR-047): the copy kept them in the journal and
 * they stay in the address history, read-only. The block shows only when the address has some.
 */
function LegacyMentions({ address, token, lang }: { address: string; token: string; lang: Lang }) {
  const ru = lang === "ru";
  const [query, setQuery] = useState({ page: 0, revision: 0 });
  const [data, setData] = useState<{ page: number; alerts: LegacyAlert[]; more: boolean } | null>();
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const params = new URLSearchParams({ source: "legacy", address, page: String(query.page) });
    void ownerFetch("/api/address-history?" + params, token, { signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!signal.aborted) { setData({ page: query.page, ...result }); setLoading(false); }
      }).catch(() => { if (!signal.aborted) { setData(null); setLoading(false); } });
    return () => controller.abort();
  }, [address, token, query]);
  function load(page: number) { setLoading(true); setQuery(before => ({ page, revision: before.revision + 1 })); }
  if (data === undefined || (data && !data.alerts.length && !data.page)) return null;
  const title = ru ? "Сигналы радара до переноса" : "Radar signals before the move";
  return <section className="space-y-3 rounded-card border border-rule bg-surface p-5 shadow-card sm:p-6 text-sm" aria-label={title} aria-busy={loading || undefined}>
    <h2 className="type-h2">{title}</h2>
    {data === null ? <Notice kind="error" live action={<Button size="sm" loading={loading} loadingLabel={ru ? "Повторяем…" : "Retrying…"}
      onClick={() => load(query.page)}>{ru ? "Повторить" : "Retry"}</Button>}>
      {ru ? "Сигналы до переноса недоступны." : "Signals before the move are unavailable."}</Notice>
      : <>
        <p className="text-ink-soft">{ru ? "Пришли без роста риска и задачами не стали. Только для чтения." : "They came without a rise of risk and became no tasks. Read-only."}</p>
        <ul className="divide-y divide-rule">{data.alerts.map(alert => <li key={alert.id} className="space-y-1 py-2">
          <a className="link inline-flex min-h-11 items-center" href={href(`/inbox?signal=${alert.id}`, lang)}>{fmtDateTime(alert.createdAt, lang)} UTC · {LEGACY_STATUS_LABELS[alert.status][lang]}</a>
          {legacyLines(alert, lang).map(line => <p key={line} className="break-words text-ink-soft">{line}</p>)}
        </li>)}</ul>
        {(data.page > 0 || data.more) && <div className="flex gap-2">
          <Button size="sm" disabled={loading || !data.page} onClick={() => load(data.page - 1)}>{ru ? "Назад" : "Previous"}</Button>
          <Button size="sm" disabled={loading || !data.more} onClick={() => load(data.page + 1)}>{ru ? "Дальше" : "Next"}</Button>
        </div>}
      </>}
  </section>;
}

type ListHits = { lists: NamedList[]; memberships: WalletMembership[] };

function ListMentions({ token, address, lang }: { token: string; address: string; lang: Lang }) {
  const ru = lang === "ru";
  const [data, setData] = useState<ListHits | null>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void requestNamedList<ListHits>(token, { action: "walletLists", address }, signal)
      .then(result => { if (!signal.aborted) setData(result); })
      .catch(() => { if (!signal.aborted) setData(null); });
    function refresh() { setData(undefined); setRevision(n => n + 1); }
    const next = new Date();
    next.setUTCHours(24, 0, 1, 0);
    const timer = window.setTimeout(refresh, Math.max(1, next.getTime() - Date.now()));
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [address, token, revision]);
  const title = ru ? "Именованные списки" : "Named lists";
  const today = new Date().toISOString().slice(0, 10);
  const lists = new Map(data?.lists.map(list => [list.id, list]));
  const rows = data?.memberships.flatMap(entry => {
    const list = lists.get(entry.list_id);
    if (!list) return [];
    return [{ entry, list, expired: Boolean(entry.valid_until && entry.valid_until < today) }];
  }).sort((a, b) => Number(a.expired) - Number(b.expired) || a.list.name.localeCompare(b.list.name, lang));
  const active = new Set(rows?.filter(row => !row.expired).map(row => row.list.category));
  return <section className="space-y-3 rounded-card border border-rule bg-surface p-5 shadow-card sm:p-6 text-sm" aria-label={title}>
    <h2 className="type-h2">{title}</h2>
    {data === null ? <Notice kind="error" live action={<Button size="sm" onClick={() => { setData(undefined); setRevision(n => n + 1); }}>{ru ? "Повторить" : "Retry"}</Button>}>
      {ru ? "Списки недоступны." : "Lists unavailable."}</Notice>
      : !rows ? <p role="status">{ru ? "Ищем записи…" : "Finding entries…"}</p>
      : !rows.length ? <p>{ru ? "В именованных списках совпадений нет." : "No matches in named lists."}</p>
      : <>
        {active.has("blacklist") && active.has("trusted") && <p className="text-warn-text">
          {ru ? "Адрес одновременно в чёрном списке и в доверенных." : "Address is both blocked and trusted."}</p>}
        <ul className="divide-y divide-rule">{rows.map(({ entry, list, expired }) => <li className="space-y-1 py-3 text-sm" key={entry.id}>
          <a className={`inline-flex min-h-11 items-center font-semibold wrap-anywhere ${expired ? "text-ink-soft underline" : "link"}`}
            href={href(namedWalletPath(list.id, address, entry.id), lang)}>{list.name}</a>
          <p className="flex flex-wrap items-center gap-2">
            <Badge tone={LIST_TONE[list.category]}>{list.category === "custom" ? (ru ? "Пользовательский" : "Custom") : personalCategoryLabel[list.category][lang]}</Badge>
            <span className="type-meta text-ink-soft">{expired ? (ru ? "срок истёк" : "expired")
              : entry.valid_until ? `${ru ? "действует по" : "valid through"} ${entry.valid_until} UTC` : (ru ? "без срока" : "no expiry")}</span>
          </p>
          {entry.reason && <p className="break-words">{entry.reason}</p>}
          <p className="type-meta text-ink-soft">{ru ? "Добавлено" : "Added"} · {fmtDateTime(entry.created_at, lang)} UTC</p>
        </li>)}</ul>
      </>}
  </section>;
}
