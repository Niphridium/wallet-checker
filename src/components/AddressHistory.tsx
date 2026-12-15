"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { transactionUrl } from "@/lib/risk/evidence";
import type { Chain } from "@/lib/risk/types";
import { requestNamedList } from "@/lib/lists/client";
import { personalCategoryLabel } from "@/lib/lists/model";
import { namedWalletPath, type WalletMembership, type NamedList } from "@/lib/lists/named";
import { browserStorage } from "@/lib/storage/browser";

const sources = {
  report: { ru: "Отчёт", en: "Report" }, case: { ru: "Кейс", en: "Case" },
  alert: { ru: "Алерт", en: "Alert" }, personal_list: { ru: "Личный список", en: "Personal list" },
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
type Mention = {
  source_type: keyof typeof sources; source_id: string; version: number; role: keyof typeof roles; tx_id: string; seen_at: string; annotation_ids?: string[] | null;
};
type Results = { address: string; chain: Chain; mentions: Mention[]; more: boolean };
const action = "rounded-lg border border-rule px-4 py-2 text-sm hover:border-brand disabled:opacity-50";

function sourceHref(item: Mention, lang: Lang) {
  switch (item.source_type) {
    case "report": return `${href("/account", lang)}?report=${item.source_id}#saved-report`;
    case "case": return `${href(`/cases/${item.source_id}`, lang)}?version=${item.version}`;
    case "alert": return `${href("/monitoring/alerts", lang)}?alert=${encodeURIComponent(item.source_id)}#monitoring-alerts`;
    case "personal_list": return `${href("/lists", lang)}?entry=${encodeURIComponent(item.source_id)}`;
  }
}

export function AddressHistory({ url, publicKey, lang }: { url: string; publicKey: string; lang: Lang }) {
  const raw = useSearchParams().get("address") ?? "";
  const initial = raw.length <= 100 ? raw.trim() : "";
  const client = browserStorage(url, publicKey);
  const [session, setSession] = useState<Session | null>();
  useEffect(() => {
    const { data } = client.auth.onAuthStateChange((_event, current) => setSession(current));
    return () => data.subscription.unsubscribe();
  }, [client]);
  if (session === undefined) return <p role="status">{lang === "ru" ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) return <a className={action} href={href("/account", lang) + "?" + new URLSearchParams({ next: href("/address-history?" + new URLSearchParams({ address: initial }), lang) })}>{lang === "ru" ? "Войти через кабинет" : "Sign in through your account"}</a>;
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
    void fetch("/api/address-history?" + params, {
      signal, cache: "no-store", headers: { Authorization: "Bearer " + token },
    }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (!signal.aborted) { setResult(data); setPage(query.next); setMessage(""); }
    }).catch(error => {
      if (!signal.aborted) setMessage(error instanceof Error && error.message === "invalid_address"
        ? (ru ? "Проверьте адрес основной сети TRON или BTC." : "Enter a valid TRON or BTC mainnet address.")
        : (ru ? "Поиск сейчас недоступен." : "Address history is currently unavailable."));
    });
    return () => controller.abort();
  }, [query, token, ru]);
  const waiting = Boolean(query && !result && !message);

  return <div className="space-y-5">
    <form className="glass space-y-3 rounded-xl p-5" onSubmit={event => { event.preventDefault(); void search(input, 0); }}>
      <label className="block text-sm">{ru ? "Адрес TRON или BTC" : "TRON or BTC address"}
        <input className="mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2 font-mono" value={input}
          maxLength={100} required onChange={event => setInput(event.target.value)} />
      </label>
      <button className={action} disabled={waiting || !input.trim()}>{ru ? "Найти упоминания" : "Find mentions"}</button>
    </form>
    {waiting && <p role="status">{ru ? "Ищем в сохранённых материалах…" : "Searching saved records…"}</p>}
    {message && <p role="status" className="text-warn">{message}</p>}
    {result && <ListMentions key={result.address} address={result.address} lang={lang} token={token} />}
    {result && <TransactionMentions key={result.address} address={result.address} lang={lang} token={token} />}
    {result && <section className="glass rounded-xl p-5">
      <h2 className="break-all font-mono text-sm">{result.chain === "bitcoin" ? "BTC" : "TRON"} · {result.address}</h2>
      {!result.mentions.length && <p className="mt-3 text-sm text-ink-soft">{ru ? "В отчётах, кейсах, алертах и основном списке совпадений нет." : "No matches in reports, cases, alerts or the default list."}</p>}
      <ul className="mt-2 divide-y divide-rule">
        {result.mentions.map(item => <li key={JSON.stringify(item)} className="space-y-1 py-3 text-sm">
          <a className="font-medium text-brand underline" href={sourceHref(item, lang) + (item.source_type === "case"
            ? "&address=" + encodeURIComponent(result.address) + "#case-graph" : "")}>
            {sources[item.source_type][lang]}{item.version ? ` · ${ru ? "версия" : "version"} ${item.version}` : ""}
          </a>
          <p>{roles[item.role][lang]} · {fmtDateTime(item.seen_at, lang)} UTC</p>
          {item.source_type === "case" && item.annotation_ids?.map((id, i, ids) => <a key={id}
            className="block text-brand underline" href={sourceHref(item, lang) + "&node=" + encodeURIComponent("annotation:" + id) + "#case-graph"}>
            {ru ? "Открыть заметку" : "Open note"}{ids.length > 1 ? ` ${i + 1}` : ""}
          </a>)}
          {item.tx_id && <a className="break-all font-mono text-brand underline" target="_blank" rel="noreferrer"
            href={transactionUrl({ txId: item.tx_id, asset: result.chain === "bitcoin" ? "BTC" : "USDT" })}>{item.tx_id}</a>}
        </li>)}
      </ul>
      {(page > 0 || result.more) && <div className="mt-3 flex gap-2">
        <button className={action} disabled={waiting || page === 0} onClick={() => void search(result.address, page - 1)}>{ru ? "Назад" : "Previous"}</button>
        <button className={action} disabled={waiting || !result.more} onClick={() => void search(result.address, page + 1)}>{ru ? "Дальше" : "Next"}</button>
      </div>}
    </section>}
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
    void fetch("/api/address-history?" + params, { signal, cache: "no-store", headers: { Authorization: "Bearer " + token } })
      .then(async response => {
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!signal.aborted) setData(result);
      }).catch(() => { if (!signal.aborted) setData(null); });
    return () => controller.abort();
  }, [address, token, page, revision]);
  const title = ru ? "Сохранённые транзакции" : "Saved transactions";
  return <section className="glass space-y-2 rounded-xl p-5 text-sm" aria-label={title}>
    <h2 className="font-semibold">{title}</h2>
    {data === undefined ? <p role="status">{ru ? "Ищем переводы…" : "Finding transfers…"}</p>
      : data === null ? <p role="status" className="text-warn">{ru ? "Поиск транзакций недоступен. " : "Transaction search unavailable. "}
        <button className="underline" onClick={() => { setData(undefined); setRevision(n => n + 1); }}>{ru ? "Повторить" : "Retry"}</button></p>
      : <>
        {!data.transactions.length && <p>{ru ? "Совпадений в транзакциях нет." : "No matching transactions."}</p>}
        <ul className="divide-y divide-rule">{data.transactions.map(item => <li key={item.id} className="py-2">
          <a className="break-all font-mono text-brand underline" href={href("/analysis/transaction?saved=" + item.id, lang)}>{item.hash}</a>
          <p className="text-ink-soft">{item.roles.map(role => transactionRoles[role][lang]).join(" · ")} · {ru ? "Снимок" : "Snapshot"} {fmtDateTime(item.at, lang)} UTC</p>
        </li>)}</ul>
        {(page > 0 || data.more) && <div className="flex gap-2">
          <button className={action} disabled={!page} onClick={() => { setData(undefined); setPage(page - 1); }}>{ru ? "Назад" : "Previous"}</button>
          <button className={action} disabled={!data.more} onClick={() => { setData(undefined); setPage(page + 1); }}>{ru ? "Дальше" : "Next"}</button>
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
  return <section className="glass space-y-2 rounded-xl p-5 text-sm" aria-label={title}>
    <h2 className="font-semibold">{title}</h2>
    {data === null ? <p role="status" className="text-warn">{ru ? "Списки недоступны. " : "Lists unavailable. "}
      <button className="underline" onClick={() => { setData(undefined); setRevision(n => n + 1); }}>{ru ? "Повторить" : "Retry"}</button></p>
      : !rows ? <p role="status">{ru ? "Ищем записи…" : "Finding entries…"}</p>
      : !rows.length ? <p>{ru ? "В именованных списках совпадений нет." : "No matches in named lists."}</p>
      : <>
        {active.has("blacklist") && active.has("trusted") && <p className="text-warn">
          {ru ? "Адрес одновременно в чёрном списке и в доверенных." : "Address is both blocked and trusted."}</p>}
        <ul className="divide-y divide-rule">{rows.map(({ entry, list, expired }) => <li className="space-y-1 break-words py-2" key={entry.id}>
          <a className={expired ? "text-ink-soft underline" : "text-brand underline"} href={href(namedWalletPath(list.id, address, entry.id), lang)}>
            {list.name} · {list.category === "custom" ? (ru ? "Пользовательский" : "Custom") : personalCategoryLabel[list.category][lang]}
          </a>
          <p className={expired ? "text-ink-soft" : "font-medium"}>{expired ? (ru ? "Срок истёк" : "Expired")
            : entry.valid_until ? (ru ? "Действует по" : "Valid through") : (ru ? "Без срока" : "No expiry")}
            {entry.valid_until && " · " + entry.valid_until + " UTC"}</p>
          {entry.reason && <p>{entry.reason}</p>}
          <p className="text-xs text-ink-soft">{ru ? "Добавлено" : "Added"} · {fmtDateTime(entry.created_at, lang)} UTC</p>
        </li>)}</ul>
      </>}
  </section>;
}
