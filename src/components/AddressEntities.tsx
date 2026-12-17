"use client";

import { useEffect, useState } from "react";
import { EntityLabelReview } from "@/components/EntityLabelReview";
import { ofacRecordUrl, personalSourceUrl, type EntityAddress, type EntityCatalog } from "@/lib/entities/model";
import { fmtDate, fmtDateTime, href, type Lang } from "@/lib/i18n";
import type { Chain } from "@/lib/risk/types";
import { useBrowserSession } from "@/lib/storage/use-session";
import { chainLabel } from "@/lib/chains/chain";
import { ownerFetch } from "@/lib/api/client";
import { Button, buttonClass } from "@/components/ui/Button";
import { Input, Select, Field } from "@/components/ui/Field";
import { SignInPrompt } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";

type Query = { chain: Chain; source: "ofac" | "personal" | "services"; address: string; name: string; page: number };
type Picker = { select: (address: string) => void; disabled: boolean; placed: Set<string> };

export function AddressEntities({ url, publicKey, lang, address, exactOnly = false }: { url: string; publicKey: string; lang: Lang; address: string; exactOnly?: boolean }) {
  const session = useBrowserSession(url, publicKey);
  if (session === undefined) return <p role="status">{lang === "ru" ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) return <SignInPrompt lang={lang} what={exactOnly ? (lang === "ru" ? "Санкции и метки" : "Sanctions and labels") : (lang === "ru" ? "Метки адресов" : "Address labels")}
    next={exactOnly ? "/analysis/sanctions" : "/entities" + (address ? "?address=" + encodeURIComponent(address) : "")} />;
  return <Catalog key={`${session.user.id}:${address}`} token={session.access_token} lang={lang} address={address} exactOnly={exactOnly} />;
}

export function GraphEntityPicker({ token, lang, chain, pick }: { token: string; lang: Lang; chain?: Chain; pick: Picker }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)} className="rounded-md border border-rule px-2 text-sm open:pb-2">
    <summary className="min-h-11 cursor-pointer py-3 font-semibold text-ink">{lang === "ru" ? "Найти адрес по названию" : "Find an address by name"}</summary>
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
    ownerFetch(`/api/entities?${params}`, token, { signal: controller.signal })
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
    {!pick && <form className="rounded-md border border-rule bg-surface flex flex-wrap items-end gap-3 p-5" onSubmit={event => {
      event.preventDefault();
      load({ ...query, address: input.trim(), page: 0 });
    }}>
      <div className="min-w-0 flex-1">
        <Field label={ru ? "Адрес TRON или Bitcoin" : "TRON or Bitcoin address"} required>
          <Input mono className="w-full" value={input} maxLength={100} autoComplete="off" spellCheck={false} onChange={event => setInput(event.target.value)} />
        </Field>
      </div>
      <Button type="submit" size="sm" disabled={loading || !input.trim()}>{exactOnly ? (ru ? "Проверить адрес" : "Screen address") : (ru ? "Найти метки" : "Find labels")}</Button>
      {!exactOnly && query.address && <Button size="sm" onClick={() => {
        setInput("");
        load({ ...query, address: "", page: 0 });
      }}>{ru ? "К каталогу" : "Back to catalog"}</Button>}
    </form>}

    {!exactOnly && !query.address && <form className="flex flex-wrap items-end gap-3 pt-2"
      onSubmit={event => { event.preventDefault(); load({ ...query, name: name.trim(), page: 0 }); }}>
      <Field label={ru ? "Сеть" : "Network"}>
        <Select className="w-full" value={query.chain} onChange={event => load({ ...query, name: name.trim(), chain: event.target.value as Chain, page: 0 })}>
          <option value="tron">TRON</option><option value="bitcoin">Bitcoin</option>
        </Select>
      </Field>
      <Field label={ru ? "Источник" : "Source"}>
        <Select className="w-full" value={query.source} onChange={event => load({ ...query, name: name.trim(), source: event.target.value as Query["source"], page: 0 })}>
          <option value="ofac">OFAC SDN</option><option value="services">{ru ? "Публикации сервисов" : "Service disclosures"}</option><option value="personal">{ru ? "Личные списки" : "Personal lists"}</option>
        </Select>
      </Field>
      <div className="min-w-0 flex-1 basis-48">
        <Field label={ru ? "Название или метка" : "Name or label"}>
          <Input type="search" className="w-full" value={name} maxLength={120} onChange={event => setName(event.target.value)} />
        </Field>
      </div>
      <Button type="submit" size="sm" disabled={loading || (Boolean(pick) && !name.trim())}>{ru ? "Найти" : "Search"}</Button>
      {query.name && <Button variant="quiet" size="sm" onClick={() => { setName(""); load({ ...query, name: "", page: 0 }); }}>
        {ru ? "Сбросить поиск" : "Clear search"}</Button>}
    </form>}

    {loading && <p role="status" className="text-ink-soft">{ru ? "Загружаем метки…" : "Loading labels…"}</p>}
    {error && <Notice kind={error === "invalid_address" ? "warn" : "error"} live>{error === "invalid_address"
      ? (ru ? "Укажите адрес основной сети TRON или Bitcoin." : "Enter a valid TRON or Bitcoin mainnet address.")
      : (ru ? "Не удалось загрузить метки. Попробуйте ещё раз." : "Could not load labels. Try again.")}</Notice>}
    {response?.ofacAvailable === false && <Notice kind="warn" live>{ru
      ? "Актуальность OFAC не подтверждена. Показана последняя загруженная версия списка."
      : "OFAC freshness could not be confirmed. The last loaded version of the list is shown."}</Notice>}

    {response?.rows.length === 0 && <p>{query.name ? (ru ? "Совпадений в выбранной сети и источнике нет." : "No matches for this network and source.")
      : (ru ? "В этом списке меток нет." : "No labels in this list.")}</p>}
    {pick && response?.rows.length ? <ul className="max-h-64 divide-y divide-rule overflow-auto">
      {response.rows.map(item => <li key={item.address} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <div className="min-w-0"><strong>{item.ofac?.name || item.personal?.label || item.disclosure?.name}</strong>
          <p className="break-all font-mono text-xs">{chainLabel(item.chain)} · {item.address}</p></div>
        {item.disclosure && <span className="text-xs text-ink-soft">{disclosureRole(item.disclosure.role, ru)} · {item.disclosure.sourceDate}</span>}
        <Button size="sm" disabled={pick.disabled || pick.placed.has(item.address)} onClick={() => pick.select(item.address)}>
          {pick.placed.has(item.address) ? (ru ? "Уже на графе" : "On graph") : (ru ? "Добавить в граф" : "Add to graph")}</Button>
      </li>)}
    </ul> : !pick && <div className="space-y-3">
      {response?.rows.map(item => <AddressCard key={item.address} item={item} lang={lang} browse={!query.address}
        reviewToken={!exactOnly && query.address ? token : undefined} open={() => {
        setInput(item.address);
        load({ ...query, address: item.address, page: 0 });
      }} />)}
    </div>}
    {response && !query.address && (query.page > 0 || response.more) && <nav className="flex gap-2" aria-label={ru ? "Страницы каталога" : "Catalog pages"}>
      <Button size="sm" disabled={query.page === 0} onClick={() => load({ ...query, page: query.page - 1 })}>{ru ? "Назад" : "Previous"}</Button>
      <Button size="sm" disabled={!response.more} onClick={() => load({ ...query, page: query.page + 1 })}>{ru ? "Далее" : "Next"}</Button>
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
  return <article className="rounded-md border border-rule bg-surface space-y-3 p-5">
    <h2 className="break-all font-mono text-sm font-semibold">{chainLabel(item.chain)} · {item.address}</h2>
    {ofac && <section className="space-y-1 border-l-2 border-warn pl-3 text-sm">
      <h3 className="break-words font-semibold">{ofac.name || "OFAC SDN"}</h3>
      {Boolean(ofac.aliases?.length) && <p className="break-words">{ru ? "Другие имена" : "Also known as"} · {ofac.aliases?.join(", ")}</p>}
      <p>OFAC SDN{Number.isSafeInteger(ofac.uid) && ofac.uid > 0 ? ` · UID ${ofac.uid}` : ""}</p>
      <p className="text-ink-soft">{ru ? "Публикация списка" : "List publication"} · {ofac.publishDate ? fmtDate(Date.parse(ofac.publishDate), lang) : "—"}</p>
      {ofac.programs.length > 0 && <p className="break-words text-ink-soft">{ofac.programs.join(", ")}</p>}
      {publicEvidence && <a className="link inline-flex min-h-11 items-center font-medium" href={publicEvidence} target="_blank" rel="noreferrer">{ru ? "Запись OFAC" : "OFAC record"}</a>}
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
        <a className="link inline-flex min-h-11 items-center font-medium" href={`${href("/lists", lang)}?entry=${encodeURIComponent(personal.id)}`}>{ru ? "Запись личного списка" : "Personal list entry"}</a>
        {privateEvidence && <a className="link inline-flex min-h-11 items-center font-medium" href={privateEvidence} target="_blank" rel="noreferrer">{ru ? "Открыть указанный источник" : "Open recorded source"}</a>}
      </div>
    </section>}
    {disclosure && <section className="space-y-1 border-l-2 border-rule pl-3 text-sm">
      <h3 className="font-semibold">{disclosure.name}</h3>
      <p>{disclosureRole(disclosure.role, ru)} · {ru ? "по данным самой площадки на" : "reported by the service as of"} {fmtDate(Date.parse(disclosure.sourceDate), lang)}</p>
      <a className="link inline-flex min-h-11 items-center font-medium" href={disclosure.sourceUrl} target="_blank" rel="noreferrer">{ru ? "Адрес в публикации сервиса" : "Address in the service disclosure"}</a>
    </section>}
    {!disclosure && !ofac && !personal && <p className="text-sm text-ink-soft">{ru ? "Для этого адреса нет меток в OFAC SDN, публикациях сервисов или ваших списках." : "No labels in OFAC SDN, service disclosures or your lists."}</p>}
    {!browse && !personal && <a className="link inline-flex min-h-11 items-center text-sm font-medium" href={href(`/lists?${new URLSearchParams({ address: item.address })}`, lang)}>
      {ru ? "Добавить личную метку" : "Add a personal label"}
    </a>}
    {reviewToken && <EntityLabelReview address={item.address} token={reviewToken} lang={lang} hasPersonal={Boolean(personal)} />}
    <div className="flex flex-wrap items-center gap-3">
      {browse && <Button size="sm" onClick={open}>{ru ? "Все метки адреса" : "All address labels"}</Button>}
      <a className={buttonClass("secondary", "sm")} href={href("/graphs/new?address=" + encodeURIComponent(item.address), lang)}>{ru ? "Открыть в графе" : "Open in graph"}</a>
      <a className="link inline-flex min-h-11 items-center font-medium" href={href("/address-history?address=" + encodeURIComponent(item.address), lang)}>{ru ? "Где встречался адрес" : "Address mentions"}</a>
    </div>
  </article>;
}
