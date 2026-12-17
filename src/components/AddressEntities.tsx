"use client";

import { useEffect, useState, type ReactNode } from "react";
import { EntityLabelReview } from "@/components/EntityLabelReview";
import { ofacRecordUrl, personalSourceUrl, type EntityAddress, type EntityCatalog } from "@/lib/entities/model";
import { fmtDate, fmtDateTime, href, type Lang } from "@/lib/i18n";
import type { Chain } from "@/lib/risk/types";
import { useBrowserSession } from "@/lib/storage/use-session";
import { chainLabel } from "@/lib/chains/chain";
import { ownerFetch } from "@/lib/api/client";
import { personalCategoryLabel } from "@/lib/lists/model";
import { AddressText } from "@/components/ui/AddressText";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { Input, Select, Field } from "@/components/ui/Field";
import { SignInPrompt } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { Choice, NETWORK_CHOICES } from "@/programs/graph/Choice";

/** A card of «Стеклянный пульт»: white, radius 18, a rule border and a soft shadow. */
const CARD = "rounded-card border border-rule bg-surface p-5 shadow-card sm:p-6";
/** A table is a card from 640 px up; on a phone its rows are the cards (no card inside a card). */
const LIST_CARD = "sm:rounded-card sm:border sm:border-rule sm:bg-surface sm:p-6 sm:shadow-card";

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

  const browse = !exactOnly && !query.address;
  return <div className="space-y-5">
    {!pick && <form className={`${CARD} flex flex-wrap items-end gap-3`} onSubmit={event => {
      event.preventDefault();
      load({ ...query, address: input.trim(), page: 0 });
    }}>
      <div className="min-w-0 flex-1 basis-64">
        <Field label={ru ? "Адрес TRON или Bitcoin" : "TRON or Bitcoin address"} required>
          <Input mono className="w-full" value={input} maxLength={100} autoComplete="off" spellCheck={false} onChange={event => setInput(event.target.value)} />
        </Field>
      </div>
      {/* The search is the main button until an address is open; then its label review is. */}
      <Button type="submit" variant={exactOnly || !query.address ? "primary" : "secondary"} className="max-sm:w-full" disabled={loading || !input.trim()}>
        {exactOnly ? (ru ? "Проверить адрес" : "Screen address") : (ru ? "Найти метки" : "Find labels")}</Button>
      {!exactOnly && query.address && <Button variant="quiet" className="max-sm:w-full" onClick={() => {
        setInput("");
        load({ ...query, address: "", page: 0 });
      }}>{ru ? "К каталогу" : "Back to catalog"}</Button>}
    </form>}

    {browse && <form className={pick ? "space-y-3 pt-2" : `${CARD} space-y-4`}
      onSubmit={event => { event.preventDefault(); load({ ...query, name: name.trim(), page: 0 }); }}>
      {!pick && <h2 className="type-h2">{ru ? "Каталог меток" : "Label catalog"}</h2>}
      <div className="flex flex-wrap items-end gap-3">
        <Choice name="chain" label={ru ? "Сеть" : "Network"} value={query.chain} options={NETWORK_CHOICES}
          onChange={chain => load({ ...query, name: name.trim(), chain, page: 0 })} />
        <div className="min-w-0 flex-1 basis-48 sm:flex-none">
          <Field label={ru ? "Источник" : "Source"}>
            <Select className="w-full" value={query.source} onChange={event => load({ ...query, name: name.trim(), source: event.target.value as Query["source"], page: 0 })}>
              <option value="ofac">OFAC SDN</option><option value="services">{ru ? "Публикации сервисов" : "Service disclosures"}</option><option value="personal">{ru ? "Личные списки" : "Personal lists"}</option>
            </Select>
          </Field>
        </div>
        <div className="min-w-0 flex-1 basis-56">
          <Field label={ru ? "Название или метка" : "Name or label"}>
            <Input type="search" className="w-full" value={name} maxLength={120} onChange={event => setName(event.target.value)} />
          </Field>
        </div>
        <Button type="submit" size={pick ? "sm" : "md"} disabled={loading || (Boolean(pick) && !name.trim())}>{ru ? "Найти" : "Search"}</Button>
        {query.name && <Button variant="quiet" size={pick ? "sm" : "md"} onClick={() => { setName(""); load({ ...query, name: "", page: 0 }); }}>
          {ru ? "Сбросить поиск" : "Clear search"}</Button>}
      </div>
    </form>}

    {loading && <p role="status" className="text-ink-soft">{ru ? "Загружаем метки…" : "Loading labels…"}</p>}
    {error && <Notice kind={error === "invalid_address" ? "warn" : "error"} live>{error === "invalid_address"
      ? (ru ? "Укажите адрес основной сети TRON или Bitcoin." : "Enter a valid TRON or Bitcoin mainnet address.")
      : (ru ? "Не удалось загрузить метки. Попробуйте ещё раз." : "Could not load labels. Try again.")}</Notice>}
    {response?.ofacAvailable === false && <Notice kind="warn" live>{ru
      ? "Актуальность OFAC не подтверждена. Показана последняя загруженная версия списка."
      : "OFAC freshness could not be confirmed. The last loaded version of the list is shown."}</Notice>}

    {response?.rows.length === 0 && <p className="text-sm text-ink-soft">{query.name ? (ru ? "Совпадений в выбранной сети и источнике нет." : "No matches for this network and source.")
      : (ru ? "В этом списке меток нет." : "No labels in this list.")}</p>}
    {pick && response?.rows.length ? <ul className="max-h-64 divide-y divide-rule overflow-auto">
      {response.rows.map(item => <li key={item.address} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <div className="min-w-0"><p className="font-semibold wrap-anywhere">{labelName(item)}</p>
          <p className="break-all font-mono text-xs" translate="no">{chainLabel(item.chain)} · {item.address}</p></div>
        {item.disclosure && <span className="type-small text-ink-soft">{disclosureRole(item.disclosure.role, ru)} · {item.disclosure.sourceDate}</span>}
        <Button size="sm" disabled={pick.disabled || pick.placed.has(item.address)} onClick={() => pick.select(item.address)}>
          {pick.placed.has(item.address) ? (ru ? "Уже на графе" : "On graph") : (ru ? "Добавить в граф" : "Add to graph")}</Button>
      </li>)}
    </ul> : !pick && browse ? Boolean(response?.rows.length) && <section aria-label={ru ? "Метки каталога" : "Catalog labels"} className={LIST_CARD}>
      <DataTable caption={ru ? "Метки каталога" : "Catalog labels"} rows={response?.rows ?? []} rowKey={item => item.address} empty={null}
        columns={[
          { key: "name", header: ru ? "Название и адрес" : "Name and address", primary: true, render: item => <div className="min-w-0 space-y-1">
            <p className="font-semibold wrap-anywhere">{labelName(item)}</p>
            <p className="font-mono text-xs break-all text-ink-soft" translate="no">{chainLabel(item.chain)} · {item.address}</p>
          </div> },
          { key: "source", header: ru ? "Источник" : "Source", render: item => <SourcePills item={item} lang={lang} /> },
          { key: "open", header: ru ? "Открыть" : "Open", align: "right", render: item => <Button variant="quiet" size="sm" onClick={() => {
            setInput(item.address);
            load({ ...query, address: item.address, page: 0 });
          }}>{ru ? "Все метки ›" : "All labels ›"}</Button> },
        ]} />
    </section> : !pick && <div className="space-y-4">
      {response?.rows.map(item => <AddressCard key={item.address} item={item} lang={lang}
        reviewToken={!exactOnly && query.address ? token : undefined} />)}
    </div>}
    {response && browse && (query.page > 0 || response.more) && <nav className="flex gap-2" aria-label={ru ? "Страницы каталога" : "Catalog pages"}>
      <Button size="sm" disabled={query.page === 0} onClick={() => load({ ...query, page: query.page - 1 })}>{ru ? "Назад" : "Previous"}</Button>
      <Button size="sm" disabled={!response.more} onClick={() => load({ ...query, page: query.page + 1 })}>{ru ? "Далее" : "Next"}</Button>
    </nav>}
  </div>;
}

/** The name a label gives the address: the OFAC name, the personal label or the service. */
function labelName(item: EntityAddress) {
  return item.ofac ? item.ofac.name || "OFAC SDN" : item.personal?.label || item.disclosure?.name || "";
}

/** Where the labels come from, as pills: OFAC red, a service blue, a personal list in the colour of its kind. */
function SourcePills({ item, lang }: { item: EntityAddress; lang: Lang }) {
  const ru = lang === "ru";
  return <span className="flex flex-wrap gap-1.5">
    {item.ofac && <Badge tone="danger">OFAC SDN</Badge>}
    {item.disclosure && <Badge tone="blue">{ru ? "Публикация сервиса" : "Service disclosure"}</Badge>}
    {item.personal && <Badge tone={item.personal.category === "trusted" ? "safe" : "danger"}>{personalCategoryLabel[item.personal.category][lang]}</Badge>}
  </span>;
}

function disclosureRole(role: "hot" | "cold", ru: boolean) {
  if (role === "hot") return ru ? "Горячий кошелёк" : "Hot wallet";
  return ru ? "Холодный кошелёк" : "Cold wallet";
}

/** One address with all its labels: OFAC, a service disclosure and the owner's own label, then the owner's review of that label. */
function AddressCard({ item, lang, reviewToken }: { item: EntityAddress; lang: Lang; reviewToken?: string }) {
  const ru = lang === "ru";
  const { ofac, personal, disclosure } = item;
  const publicEvidence = ofac && ofacRecordUrl(ofac.uid);
  const privateEvidence = personal && personalSourceUrl(personal.source);
  return <article className={`${CARD} space-y-5`}>
    <header className="space-y-3">
      <p className="type-kicker">{ru ? "Метки адреса" : "Address labels"} · {chainLabel(item.chain)}</p>
      <AddressText value={item.address} copy lang={lang} />
      <SourcePills item={item} lang={lang} />
    </header>
    {ofac && <Part title={ofac.name || "OFAC SDN"}>
      {Boolean(ofac.aliases?.length) && <p className="break-words">{ru ? "Другие имена" : "Also known as"} · {ofac.aliases?.join(", ")}</p>}
      <p>OFAC SDN{Number.isSafeInteger(ofac.uid) && ofac.uid > 0 ? ` · UID ${ofac.uid}` : ""}</p>
      <p className="text-ink-soft">{ru ? "Публикация списка" : "List publication"} · {ofac.publishDate ? fmtDate(Date.parse(ofac.publishDate), lang) : "—"}</p>
      {ofac.programs.length > 0 && <p className="break-words text-ink-soft">{ofac.programs.join(", ")}</p>}
      {publicEvidence && <a className="link inline-flex min-h-11 items-center font-semibold" href={publicEvidence} target="_blank" rel="noreferrer">{ru ? "Запись OFAC ↗" : "OFAC record ↗"}</a>}
    </Part>}
    {personal && <Part title={personal.label}>
      <p>{ru ? "Личный список" : "Personal list"} · {personal.category === "trusted"
        ? (ru ? "Доверенный адрес" : "Trusted address")
        : (ru ? "Чёрный список" : "Blacklist")}</p>
      <p className="text-ink-soft">{ru ? "Обновлено" : "Last updated"} · {fmtDateTime(personal.updated_at, lang)} UTC</p>
      {personal.reason && <p className="break-words">{personal.reason}</p>}
      {personal.source && <p className="break-words text-ink-soft">{ru ? "Указанный источник" : "Recorded source"} · {personal.source}</p>}
      <div className="flex flex-wrap gap-x-4">
        <a className="link inline-flex min-h-11 items-center font-semibold" href={`${href("/lists", lang)}?entry=${encodeURIComponent(personal.id)}`}>{ru ? "Запись личного списка" : "Personal list entry"}</a>
        {privateEvidence && <a className="link inline-flex min-h-11 items-center font-semibold" href={privateEvidence} target="_blank" rel="noreferrer">{ru ? "Открыть указанный источник ↗" : "Open recorded source ↗"}</a>}
      </div>
    </Part>}
    {disclosure && <Part title={disclosure.name}>
      <p>{disclosureRole(disclosure.role, ru)} · {ru ? "по данным самой площадки на" : "reported by the service as of"} {fmtDate(Date.parse(disclosure.sourceDate), lang)}</p>
      <a className="link inline-flex min-h-11 items-center font-semibold" href={disclosure.sourceUrl} target="_blank" rel="noreferrer">{ru ? "Адрес в публикации сервиса ↗" : "Address in the service disclosure ↗"}</a>
    </Part>}
    {!disclosure && !ofac && !personal && <p className="text-sm text-ink-soft">{ru ? "Для этого адреса нет меток в OFAC SDN, публикациях сервисов или ваших списках." : "No labels in OFAC SDN, service disclosures or your lists."}</p>}
    {reviewToken && <EntityLabelReview address={item.address} token={reviewToken} lang={lang} hasPersonal={Boolean(personal)} />}
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-rule pt-5">
      <ButtonLink size="sm" href={href("/graphs/new?address=" + encodeURIComponent(item.address), lang)}>{ru ? "Открыть в графе" : "Open in graph"}</ButtonLink>
      {!personal && <a className="link inline-flex min-h-11 items-center text-sm font-semibold" href={href(`/lists?${new URLSearchParams({ address: item.address })}`, lang)}>
        {ru ? "Добавить личную метку" : "Add a personal label"}</a>}
      <a className="link inline-flex min-h-11 items-center text-sm font-semibold" href={href("/address-history?address=" + encodeURIComponent(item.address), lang)}>{ru ? "Где встречался адрес" : "Address mentions"}</a>
    </div>
  </article>;
}

/** A part of the address card: a line above, its title, then small text. */
function Part({ title, children }: { title: string; children: ReactNode }) {
  return <section className="space-y-1 border-t border-rule pt-5 text-sm">
    <h3 className="type-h3 wrap-anywhere">{title}</h3>
    {children}
  </section>;
}
