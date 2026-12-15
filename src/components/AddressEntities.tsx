"use client";

import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { EntityLabelReview } from "@/components/EntityLabelReview";
import { ofacRecordUrl, personalSourceUrl, type EntityAddress, type EntityCatalog } from "@/lib/entities/model";
import { fmtDate, fmtDateTime, href, type Lang } from "@/lib/i18n";
import type { Chain } from "@/lib/risk/types";
import { browserStorage } from "@/lib/storage/browser";

const button = "rounded-lg border border-rule px-4 py-2 text-sm hover:border-brand disabled:opacity-50";
const field = "mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm";
const link = "font-medium text-brand underline";
type Query = { chain: Chain; source: "ofac" | "personal" | "services"; address: string; name: string; page: number };
type Picker = { select: (address: string) => void; disabled: boolean; placed: Set<string> };

export function AddressEntities({ url, publicKey, lang, address, exactOnly = false }: { url: string; publicKey: string; lang: Lang; address: string; exactOnly?: boolean }) {
  const client = browserStorage(url, publicKey);
  const [session, setSession] = useState<Session | null>();
  useEffect(() => {
    const { data } = client.auth.onAuthStateChange((_event, current) => setSession(current));
    return () => data.subscription.unsubscribe();
  }, [client]);
  if (session === undefined) return <p role="status">{lang === "ru" ? "Проверяем вход…" : "Checking your session…"}</p>;
  const next = href(exactOnly ? "/analysis/sanctions" : "/entities" + (address ? "?address=" + encodeURIComponent(address) : ""), lang);
  if (!session) return <a className={button} href={href("/account", lang) + "?" + new URLSearchParams({ next })}>{lang === "ru" ? "Войти через кабинет" : "Sign in through your account"}</a>;
  return <Catalog key={`${session.user.id}:${address}`} token={session.access_token} lang={lang} address={address} exactOnly={exactOnly} />;
}

export function GraphEntityPicker({ token, lang, chain, pick }: { token: string; lang: Lang; chain?: Chain; pick: Picker }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)} className="rounded-lg border border-rule p-2 text-sm">
    <summary className="cursor-pointer text-brand">{lang === "ru" ? "Найти адрес по названию" : "Find an address by name"}</summary>
    {open && <Catalog token={token} lang={lang} address="" exactOnly={false} chain={chain} pick={pick} />}
  </details>;
}

function Catalog({ token, lang, address, exactOnly, chain = "tron", pick }: {
  token: string; lang: Lang; address: string; exactOnly: boolean; chain?: Chain; pick?: Picker;
}) {
  const ru = lang === "ru";
  const [input, setInput] = useState(address);
  const [query, setQuery] = useState<Query>({ address, chain, source: "ofac", name: "", page: 0 });
  const [name, setName] = useState("");
  const [response, setResponse] = useState<EntityCatalog>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!pick && (!exactOnly || Boolean(address)));
  const needsName = Boolean(pick && !query.name);

  function load(next: Query) {
    setError("");
    setLoading(!(pick && !next.name));
    setResponse(undefined);
    setQuery(next);
  }

  useEffect(() => {
    if ((exactOnly && !query.address) || needsName) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ ...query, page: String(query.page) });
    fetch(`/api/entities?${params}`, { cache: "no-store", headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
      .then(async result => {
        const body = await result.json();
        if (!result.ok) throw new Error(body.error);
        if (!controller.signal.aborted) setResponse(body);
      })
      .catch(problem => { if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : "unavailable"); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [token, query, exactOnly, needsName]);

  return <div className="space-y-5">
    {!pick && <form className="glass flex flex-wrap items-end gap-3 rounded-xl p-5" onSubmit={event => {
      event.preventDefault();
      load({ ...query, address: input.trim(), page: 0 });
    }}>
      <label className="min-w-0 flex-1 text-sm">{ru ? "Адрес TRON или BTC" : "TRON or BTC address"}
        <input className={`${field} font-mono`} value={input} maxLength={100} onChange={event => setInput(event.target.value)} required />
      </label>
      <button className={button} disabled={loading || !input.trim()}>{exactOnly ? (ru ? "Проверить адрес" : "Screen address") : (ru ? "Найти метки" : "Find labels")}</button>
      {!exactOnly && query.address && <button type="button" className={button} onClick={() => {
        setInput("");
        load({ ...query, address: "", page: 0 });
      }}>{ru ? "К каталогу" : "Back to catalog"}</button>}
    </form>}

    {!exactOnly && !query.address && <form className="flex flex-wrap items-end gap-3 pt-2"
      onSubmit={event => { event.preventDefault(); load({ ...query, name: name.trim(), page: 0 }); }}>
      <label className="text-sm">{ru ? "Сеть" : "Network"}
        <select className={field} value={query.chain} onChange={event => load({ ...query, name: name.trim(), chain: event.target.value as Chain, page: 0 })}>
          <option value="tron">TRON</option><option value="bitcoin">BTC</option>
        </select>
      </label>
      <label className="text-sm">{ru ? "Источник" : "Source"}
        <select className={field} value={query.source} onChange={event => load({ ...query, name: name.trim(), source: event.target.value as Query["source"], page: 0 })}>
          <option value="ofac">OFAC SDN</option><option value="services">{ru ? "Публикации сервисов" : "Service disclosures"}</option><option value="personal">{ru ? "Личные списки" : "Personal lists"}</option>
        </select>
      </label>
      <label className="min-w-0 flex-1 basis-48 text-sm">{ru ? "Название или метка" : "Name or label"}
        <input type="search" className={field} value={name} maxLength={120} onChange={event => setName(event.target.value)} />
      </label>
      <button className={button} disabled={loading || (Boolean(pick) && !name.trim())}>{ru ? "Найти" : "Search"}</button>
      {query.name && <button type="button" className={link} onClick={() => { setName(""); load({ ...query, name: "", page: 0 }); }}>
        {ru ? "Сбросить поиск" : "Clear search"}</button>}
    </form>}

    {loading && <p role="status">{ru ? "Загружаем метки…" : "Loading labels…"}</p>}
    {error && <p role="status" className="text-warn">{error === "invalid_address"
      ? (ru ? "Проверьте адрес основной сети TRON или BTC." : "Enter a valid TRON or BTC mainnet address.")
      : (ru ? "Не удалось загрузить метки. Попробуйте ещё раз." : "Could not load labels. Try again.")}</p>}
    {response?.ofacAvailable === false && <p role="status" className="text-warn">{ru
      ? "Актуальность OFAC не подтверждена. Показаны доступные данные последнего снимка."
      : "OFAC freshness could not be confirmed. Available data from the last snapshot is shown."}</p>}

    {response?.rows.length === 0 && <p>{query.name ? (ru ? "Совпадений в выбранной сети и источнике нет." : "No matches for this network and source.")
      : (ru ? "В этом списке меток нет." : "No labels in this list.")}</p>}
    {pick && response?.rows.length ? <ul className="max-h-64 divide-y divide-rule overflow-auto">
      {response.rows.map(item => <li key={item.address} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <div className="min-w-0"><strong>{item.ofac?.name || item.personal?.label || item.disclosure?.name}</strong>
          <p className="break-all font-mono text-xs">{item.chain === "tron" ? "TRON" : "BTC"} · {item.address}</p></div>
        {item.disclosure && <span className="text-xs text-ink-soft">{disclosureRole(item.disclosure.role, ru)} · {item.disclosure.sourceDate}</span>}
        <button type="button" className={button} disabled={pick.disabled || pick.placed.has(item.address)} onClick={() => pick.select(item.address)}>
          {pick.placed.has(item.address) ? (ru ? "Уже на графе" : "On graph") : (ru ? "Добавить в граф" : "Add to graph")}</button>
      </li>)}
    </ul> : !pick && <div className="space-y-3">
      {response?.rows.map(item => <AddressCard key={item.address} item={item} lang={lang} browse={!query.address}
        reviewToken={!exactOnly && query.address ? token : undefined} open={() => {
        setInput(item.address);
        load({ ...query, address: item.address, page: 0 });
      }} />)}
    </div>}
    {response && !query.address && (query.page > 0 || response.more) && <nav className="flex gap-2" aria-label={ru ? "Страницы каталога" : "Catalog pages"}>
      <button className={button} disabled={query.page === 0} onClick={() => load({ ...query, page: query.page - 1 })}>{ru ? "Назад" : "Previous"}</button>
      <button className={button} disabled={!response.more} onClick={() => load({ ...query, page: query.page + 1 })}>{ru ? "Далее" : "Next"}</button>
    </nav>}
  </div>;
}

function disclosureRole(role: "hot" | "cold", ru: boolean) {
  if (role === "hot") return ru ? "Горячий кошелёк" : "Hot wallet";
  return ru ? "Холодный кошелёк" : "Cold wallet";
}

function AddressCard({ item, lang, browse, reviewToken, open }: { item: EntityAddress; lang: Lang; browse: boolean; reviewToken?: string; open: () => void }) {
  const ru = lang === "ru";
  const { ofac, personal, disclosure } = item;
  const publicEvidence = ofac && ofacRecordUrl(ofac.uid);
  const privateEvidence = personal && personalSourceUrl(personal.source);
  return <article className="glass space-y-3 rounded-xl p-5">
    <h2 className="break-all font-mono text-sm font-semibold">{item.chain === "tron" ? "TRON" : "BTC"} · {item.address}</h2>
    {ofac && <section className="space-y-1 border-l-2 border-warn pl-3 text-sm">
      <h3 className="break-words font-semibold">{ofac.name || "OFAC SDN"}</h3>
      {Boolean(ofac.aliases?.length) && <p className="break-words">{ru ? "Другие имена" : "Also known as"} · {ofac.aliases?.join(", ")}</p>}
      <p>OFAC SDN{Number.isSafeInteger(ofac.uid) && ofac.uid > 0 ? ` · UID ${ofac.uid}` : ""}</p>
      <p className="text-ink-soft">{ru ? "Публикация списка" : "List publication"} · {ofac.publishDate ? fmtDate(Date.parse(ofac.publishDate), lang) : "—"}</p>
      {ofac.programs.length > 0 && <p className="break-words text-ink-soft">{ofac.programs.join(", ")}</p>}
      {publicEvidence && <a className={link} href={publicEvidence} target="_blank" rel="noreferrer">{ru ? "Запись OFAC" : "OFAC record"}</a>}
    </section>}
    {personal && <section className="space-y-1 border-l-2 border-rule pl-3 text-sm">
      <h3 className="break-words font-semibold">{personal.label}</h3>
      <p>{ru ? "Личный список" : "Personal list"} · {personal.category === "trusted"
        ? (ru ? "Доверенный адрес" : "Trusted address")
        : (ru ? "Чёрный список" : "Blacklist")}</p>
      <p className="text-ink-soft">{ru ? "Обновлено" : "Last updated"} · {fmtDateTime(personal.updated_at, lang)} UTC</p>
      {personal.reason && <p className="break-words">{personal.reason}</p>}
      {personal.source && <p className="break-all text-ink-soft">{ru ? "Указанный источник" : "Recorded source"} · {personal.source}</p>}
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <a className={link} href={`${href("/lists", lang)}?entry=${encodeURIComponent(personal.id)}`}>{ru ? "Запись личного списка" : "Personal list entry"}</a>
        {privateEvidence && <a className={link} href={privateEvidence} target="_blank" rel="noreferrer">{ru ? "Открыть указанный источник" : "Open recorded source"}</a>}
      </div>
    </section>}
    {disclosure && <section className="space-y-1 border-l-2 border-rule pl-3 text-sm">
      <h3 className="font-semibold">{disclosure.name}</h3>
      <p>{disclosureRole(disclosure.role, ru)} · {ru ? "по данным самой площадки на" : "reported by the service as of"} {fmtDate(Date.parse(disclosure.sourceDate), lang)}</p>
      <a className={link} href={disclosure.sourceUrl} target="_blank" rel="noreferrer">{ru ? "Адрес в публикации сервиса" : "Address in the service disclosure"}</a>
    </section>}
    {!disclosure && !ofac && !personal && <p className="text-sm text-ink-soft">{ru ? "Для этого адреса нет меток в снимке OFAC, публикациях сервисов или ваших списках." : "No labels in the available OFAC snapshot, service disclosures or your lists."}</p>}
    {!browse && !personal && <a className={`${link} inline-block text-sm`} href={href(`/lists?${new URLSearchParams({ address: item.address })}`, lang)}>
      {ru ? "Добавить личную метку" : "Add a personal label"}
    </a>}
    {reviewToken && <EntityLabelReview address={item.address} token={reviewToken} lang={lang} hasPersonal={Boolean(personal)} />}
    <div className="flex flex-wrap items-center gap-3">
      {browse && <button className={button} onClick={open}>{ru ? "Все метки адреса" : "All address labels"}</button>}
      <a className={button} href={href("/graphs/new?address=" + encodeURIComponent(item.address), lang)}>{ru ? "Открыть в графе" : "Open in graph"}</a>
      <a className={link} href={href("/address-history?address=" + encodeURIComponent(item.address), lang)}>{ru ? "Где встречался адрес" : "Address mentions"}</a>
    </div>
  </article>;
}
