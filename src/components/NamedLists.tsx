"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { Lang } from "@/lib/i18n";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { fmtDateTime, href } from "@/lib/i18n";
import { entryKinds, kindLabels, namedCategories, type EntryKind, type NamedEntry, type NamedList } from "@/lib/lists/named";
import { personalCategoryLabel } from "@/lib/lists/model";
import { requestNamedList as request, personalListErrorText } from "@/lib/lists/client";

const secondary = "min-h-10 rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand disabled:opacity-50";
const primary = "min-h-10 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-brand-ink disabled:opacity-50";
const field = "block w-full min-w-0 rounded-lg border border-rule bg-paper px-3 py-2 text-sm";
const panel = "glass space-y-3 rounded-xl p-4";
const categories = { ...personalCategoryLabel, custom: { ru: "Пользовательский", en: "Custom" } };
type Props = { token: string; lang: Lang };
type Page = { rows: NamedEntry[]; total: number };

export function NamedLists({ token, lang, children }: Props & { children: ReactNode }) {
  const ru = lang === "ru";
  const [lists, setLists] = useState<NamedList[]>([]);
  const params = useSearchParams();
  const selected = params.get("list") ?? "";
  const wallet = params.get("wallet") ?? "";
  const record = params.get("record") ?? undefined;
  const [loaded, setLoaded] = useState(false);
  function select(id: string) {
    const url = new URL(window.location.href);
    url.searchParams.delete("wallet");
    url.searchParams.delete("record");
    if (id) url.searchParams.set("list", id);
    else url.searchParams.delete("list");
    window.history.replaceState(null, "", url);
  }
  const [creating, setCreating] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = lists.find(list => list.id === selected);
  useEffect(() => {
    const controller = new AbortController();
    void request<{ lists: NamedList[] }>(token, { action: "summary" }, controller.signal).then(data => {
      if (!controller.signal.aborted) { setLists(data.lists); setLoaded(true); }
    }).catch(failure => {
      if (!controller.signal.aborted) setError(personalListErrorText(failure, lang));
    });
    return () => controller.abort();
  }, [token, lang, revision]);

  function refresh() { setRevision(value => value + 1); }

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-2">
      <label className="min-w-0 max-w-full text-sm">
        <span className="sr-only">{ru ? "Выбрать список" : "Choose a list"}</span>
        <select className={field} disabled={busy} value={selected} onChange={event => {
          select(event.target.value); setCreating(false); setError("");
        }}>
          <option value="">{ru ? "Основные списки адресов" : "Default address lists"}</option>
          {lists.map(list => <option value={list.id} key={list.id}>{list.name} · {categories[list.category][lang]} · {list.entries}</option>)}
        </select>
      </label>
      <button type="button" className={secondary} disabled={busy} aria-expanded={creating}
        onClick={() => { setCreating(!creating); setError(""); }}>{ru ? "+ Новый список" : "+ New list"}</button>
    </div>
    {creating && <form className={panel + " flex flex-wrap items-end gap-3 space-y-0"} onSubmit={async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      setBusy(true); setError("");
      try {
        const result = await request<{ id: string }>(token, { action: "create", name: form.get("name"), category: form.get("category") });
        setLoaded(false); select(result.id); refresh(); setCreating(false);
      } catch (failure) {
        setError(personalListErrorText(failure, lang));
      } finally { setBusy(false); }
    }}>
      <label className="min-w-0 flex-1 basis-52 text-sm">{ru ? "Название списка" : "List name"}
        <input className={field} name="name" required maxLength={80} disabled={busy} />
      </label>
      <label className="text-sm">{ru ? "Тип списка" : "List type"}
        <select className={field} name="category" defaultValue="custom" disabled={busy}>
          {namedCategories.map(type => <option value={type} key={type}>{categories[type][lang]}</option>)}
        </select>
      </label>
      <button className={primary} disabled={busy}>{ru ? "Создать" : "Create"}</button>
      <button type="button" className={secondary} disabled={busy} onClick={() => setCreating(false)}>{ru ? "Отмена" : "Cancel"}</button>
    </form>}
    {error && <p role="alert" className="text-warn">{error} <button className={secondary} onClick={() => { setError(""); refresh(); }}>{ru ? "Обновить" : "Refresh"}</button></p>}
    {!selected ? children : active ? <Entries key={JSON.stringify([selected, wallet, record])} wallet={wallet} record={record} showAll={() => select(selected)} list={active} token={token} lang={lang}
      refresh={refresh} deleted={() => { select(""); refresh(); }} /> : loaded ? <div className="space-y-2">
      <p role="status">{ru ? "Список недоступен." : "List unavailable."}</p>
      <button className={secondary} onClick={() => select("")}>{ru ? "К основным спискам" : "Back to default lists"}</button>
    </div> : <p role="status">{ru ? "Загружаем список…" : "Loading list…"}</p>}
  </div>;
}

function Entries({ token, lang, list, refresh, deleted, wallet, record, showAll }: Props & { wallet: string; record?: string; showAll: () => void; list: NamedList; refresh: () => void; deleted: () => void }) {
  const ru = lang === "ru";
  const [kind, setKind] = useState<EntryKind>("wallet_address");
  const [search, setSearch] = useState({ kind: "", query: "", page: 0 });
  const [draft, setDraft] = useState("");
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState<Page>();
  const [confirm, setConfirm] = useState<string>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState<{ ready: number; invalid: number[] }>();
  const listId = list.id;
  useEffect(() => {
    const controller = new AbortController();
    void request<Page>(token, wallet ? { action: "walletEntry", list: listId, address: wallet, record } : { action: "search", list: listId, ...search, kind: search.kind || undefined }, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        if (!result.rows.length && search.page > 0) setSearch({ ...search, page: 0 });
        else setPage(result);
      }).catch(failure => { if (!controller.signal.aborted) setError(personalListErrorText(failure, lang)); });
    return () => controller.abort();
  }, [listId, token, search, revision, lang, wallet, record]);

  function filter(next: typeof search) {
    setConfirm(undefined); setPage(undefined); setSearch(next); setError(""); setNotice("");
  }

  async function change(action: "remove" | "delete" | "add" | "preview" | "import", body: object = {}) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const payload = { action, list: listId, ...body };
      if (action === "preview") {
        setPreview(await request<{ ready: number; invalid: number[] }>(token, payload));
        return;
      }
      const result = await request<{ added?: number; duplicates?: number }>(token, payload);
      if (action === "delete") { deleted(); return; }
      if (action === "import") { setCsv(""); setPreview(undefined); }
      if (action === "add" || action === "import") {
        setSearch({ query: "", page: 0, kind: "" }); setDraft("");
        setNotice(ru ? `Добавлено · ${result.added}. Уже в списке · ${result.duplicates}` : `Added · ${result.added}. Already listed · ${result.duplicates}`);
      }
      setConfirm(undefined); setPage(undefined); setRevision(value => value + 1); refresh();
      return result.added;
    } catch (failure) { setError(personalListErrorText(failure, lang)); }
    finally { setBusy(false); }
  }

  const options = entryKinds.map(key => <option key={key} value={key}>{kindLabels[key][lang]}</option>);
  return <section className="space-y-3" aria-label={list.name}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="min-w-0 break-words text-xl font-semibold">{list.name} · {list.entries}</h2>
      {wallet ? <button className={secondary} onClick={showAll} disabled={busy}>{ru ? "Весь список" : "Show full list"}</button>
        : <button className="text-sm text-warn underline" disabled={busy} onClick={() => setConfirm("list")}>{ru ? "Удалить список" : "Delete list"}</button>}
    </div>
    {confirm === "list" && <div className={panel}>
      <p className="break-words">{ru ? `Удалить список «${list.name}» и все его записи?` : `Delete “${list.name}” and all its entries?`}</p>
      <button disabled={busy} className={secondary + " mr-2 text-warn"} onClick={() => void change("delete")}>{ru ? "Удалить со всеми записями" : "Delete with all entries"}</button>
      <button className={secondary} onClick={() => setConfirm(undefined)}>{ru ? "Отмена" : "Cancel"}</button>
    </div>}
    {notice && <p role="status" className="text-brand">{notice}</p>}
    {error && <p role="alert" className="text-warn">{error} <button className={secondary} onClick={() => filter({ ...search })}>{ru ? "Обновить" : "Refresh"}</button></p>}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.48fr)]">
      {!wallet && <aside className="min-w-0 space-y-3 lg:col-start-2 lg:row-start-1">
        <form className={panel} onSubmit={async event => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          const added = await change("add", { entry: { kind, value: data.get("value"), reason: data.get("reason"), valid_until: data.get("date") || null } });
          if (added) { form.reset(); setKind("wallet_address"); }
        }}>
          <h3 className="font-semibold">{ru ? "Добавить запись" : "Add entry"}</h3>
          <fieldset disabled={busy} className="space-y-3 text-sm">
            <label className="block">{ru ? "Тип записи" : "Kind"}
              <select className={field} value={kind} onChange={event => setKind(event.target.value as EntryKind)}>{options}</select>
            </label>
            <label className="block">{ru ? "Значение" : "Value"}
              <input className={field} key={kind} autoComplete="off" required name="value" maxLength={254} placeholder={kindLabels[kind].example} />
            </label>
            {kind === "document_number" && <p className="text-xs text-ink-soft">{ru ? "Сохраняется только хеш. Для поиска введите номер целиком." : "Only a hash is stored. Search by the full number."}</p>}
            <label className="block">{ru ? "Причина" : "Reason"}<input className={field} name="reason" maxLength={500} /></label>
            <label className="block">{ru ? "Действует по дату включительно (UTC)" : "Valid through (UTC, inclusive)"}<input type="date" className={field} name="date" /></label>
            <button className={primary}>{ru ? "Добавить" : "Add"}</button>
          </fieldset>
        </form>
        <details className={panel}>
          <summary className="cursor-pointer font-semibold">{ru ? "Импорт CSV" : "CSV import"}</summary>
          <p className="break-words text-xs text-ink-soft">{ru ? "До 1000 строк. Первые два поля обязательны. Дата в формате ГГГГ-ММ-ДД." : "Up to 1,000 rows. First two fields required. Dates use YYYY-MM-DD."} kind,value,reason,network,valid_until</p>
          <p className="break-words font-mono text-xs">{entryKinds.join(", ")}</p>
          <input type="file" accept=".csv,text/csv" disabled={busy} className="block w-full text-sm" aria-label="CSV" onChange={async event => {
            const file = event.target.files?.[0]; event.target.value = "";
            setPreview(undefined); setCsv("");
            if (!file) return;
            if (file.size > 500000) { setError(ru ? "Максимум 500 КБ." : "Maximum 500 KB."); return; }
            try { setCsv(await file.text()); } catch { setError(ru ? "Не удалось прочитать файл." : "Could not read file."); }
          }} />
          <button className={secondary} disabled={busy || !csv} onClick={() => void change("preview", { csv })}>{ru ? "Проверить CSV" : "Validate CSV"}</button>
          {preview && <div className="space-y-2 text-sm">
            <p>{ru ? "Готово" : "Ready"} · {preview.ready}</p>
            {preview.invalid.length ? <p className="text-warn">{ru ? "Ошибки в записях" : "Invalid entries"} · {preview.invalid.slice(0,10).join(", ")}</p>
              : <button className={primary} disabled={busy} onClick={() => void change("import", { csv })}>{ru ? "Импортировать" : "Import"}</button>}
          </div>}
        </details>
      </aside>}
      <div className="min-w-0 space-y-3 lg:col-start-1 lg:row-start-1">
        {wallet ? <p className="text-sm text-ink-soft">{ru ? "Запись кошелька" : "Wallet entry"} · {categories[list.category][lang]}</p>
          : <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); filter({ ...search, query: draft, page: 0 }); }}>
          <input aria-label={ru ? "Поиск в списке" : "Search list"} className={field + " flex-1 basis-48"} maxLength={254}
            value={draft} placeholder={ru ? "Значение, причина или номер документа" : "Value, reason or document number"} onChange={event => setDraft(event.target.value)} />
          <select aria-label={ru ? "Фильтр по типу" : "Filter by kind"} className={field + " w-auto"} value={search.kind} onChange={event => filter({ kind: event.target.value, query: draft, page: 0 })}>
            <option value="">{ru ? "Все типы" : "All kinds"}</option>{options}
          </select>
          <button className={secondary}>{ru ? "Найти" : "Search"}</button>
        </form>}
        {wallet && page && !page.total && <p role="status">{ru ? "Запись удалена или недоступна." : "Entry removed or unavailable."}</p>}
        {!page && !error && <p role="status">{ru ? "Загрузка…" : "Loading…"}</p>}
        {page && !wallet && <p className="text-sm text-ink-soft">{ru ? "Найдено" : "Found"} · {page.total}</p>}
        {!!page?.rows.length && <ul className="glass divide-y divide-rule rounded-xl px-4">{page.rows.map(row => <li key={row.id} className="space-y-2 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1 basis-44">
              <p className="break-all font-mono text-sm">{row.value ?? (ru ? "Хеш документа" : "Document hash")}</p>
              <p className="text-xs text-ink-soft">{kindLabels[row.kind][lang]} {row.chain && (row.chain === "tron" ? "TRON" : "BTC")} · {fmtDateTime(row.created_at, lang)} UTC</p>
            </div>
            <button disabled={busy} className={secondary} onClick={() => setConfirm(row.id)}>{ru ? "Убрать" : "Remove"}</button>
          </div>
          {row.kind === "wallet_address" && row.value && <Link className="inline-block text-sm text-brand underline"
            href={href("/address-history?" + new URLSearchParams({ address: row.value }), lang)}>{ru ? "Где встречался адрес?" : "Find address mentions"}</Link>}
          {row.kind !== "wallet_address" && <div className="flex flex-wrap gap-2 text-xs text-ink-soft">
            <span>{ru ? "Совпавшие заявки KYC" : "Matched KYC applications"} · {row.applications.length}</span>
            {row.applications.map(id => <Link key={id} className="text-brand underline"
              href={href("/review/kyc?application=" + encodeURIComponent(id), lang) + "#application-review"}>{id}</Link>)}
          </div>}
          {row.reason && <p className="break-words text-sm">{row.reason}</p>}
          {row.valid_until && <p className="text-xs text-ink-soft">{row.valid_until < new Date().toISOString().slice(0,10) ? (ru ? "Срок истёк" : "Expired") : (ru ? "Действует по" : "Valid through")} · {row.valid_until} UTC</p>}
          {confirm === row.id && <div className="flex flex-wrap gap-2">
            <button disabled={busy} className={secondary + " text-warn"} onClick={() => void change("remove", { id: row.id })}>{ru ? "Убрать запись" : "Remove entry"}</button>
            <button className={secondary} onClick={() => setConfirm(undefined)}>{ru ? "Отмена" : "Cancel"}</button>
          </div>}
        </li>)}</ul>}
        {page && page.total > 20 && <div className="flex gap-2">
          <button className={secondary} disabled={!search.page} onClick={() => filter({ ...search, page: search.page - 1 })}>{ru ? "Назад" : "Previous"}</button>
          <button className={secondary} disabled={(search.page + 1) * 20 >= page.total} onClick={() => filter({ ...search, page: search.page + 1 })}>{ru ? "Дальше" : "Next"}</button>
        </div>}
      </div>
    </div>
  </section>;
}
