"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { Lang } from "@/lib/i18n";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { fmtDateTime, href } from "@/lib/i18n";
import { namedCategories, type NamedCategory, type NamedEntry, type NamedList } from "@/lib/lists/named";
import { personalCategoryLabel } from "@/lib/lists/model";
import { requestNamedList as request, personalListErrorText } from "@/lib/lists/client";
import { chainLabel } from "@/lib/chains/chain";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { Input, Select, Field } from "@/components/ui/Field";
import { MoreMenu } from "@/components/ui/MoreMenu";
import { Notice } from "@/components/ui/Notice";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Choice } from "@/programs/graph/Choice";
import { ChevronDown, Plus } from "lucide-react";

/** A card of «Стеклянный пульт»: white, radius 18, a rule border and a soft shadow. */
const CARD = "rounded-card border border-rule bg-surface p-5 shadow-card sm:p-6";
/** A list is a card from 640 px up; on a phone its rows are the cards (no card inside a card). */
const LIST_CARD = "sm:rounded-card sm:border sm:border-rule sm:bg-surface sm:p-6 sm:shadow-card";
const categories = { ...personalCategoryLabel, custom: { ru: "Пользовательский", en: "Custom" } };
/** The kind of a list by its word and colour: blocked, trusted or the owner's own. */
const CATEGORY_TONE = { blacklist: "danger", trusted: "safe", custom: "neutral" } as const;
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

  return <div className="space-y-5">
    {/* Which list is open: the default lists or one of the named ones; a new list is a secondary step. */}
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-0 max-w-full flex-1 basis-64 sm:flex-none">
        <Field label={ru ? "Список" : "List"}>
          <Select className="w-full min-w-0" disabled={busy} value={selected} onChange={event => {
            select(event.target.value); setCreating(false); setError("");
          }}>
            <option value="">{ru ? "Основные списки адресов" : "Default address lists"}</option>
            {lists.map(list => <option value={list.id} key={list.id}>{list.name} · {categories[list.category][lang]} · {list.entries}</option>)}
          </Select>
        </Field>
      </div>
      <Button disabled={busy} aria-expanded={creating} icon={<Plus aria-hidden className="size-4" />}
        onClick={() => { setCreating(!creating); setError(""); }}>{ru ? "Новый список" : "New list"}</Button>
    </div>
    {creating && <NewListForm busy={busy} lang={lang} cancel={() => setCreating(false)} create={async (name, category) => {
      setBusy(true); setError("");
      try {
        const result = await request<{ id: string }>(token, { action: "create", name, category });
        setLoaded(false); select(result.id); refresh(); setCreating(false);
      } catch (failure) {
        setError(personalListErrorText(failure, lang));
      } finally { setBusy(false); }
    }} />}
    {error && <Notice kind="error" live action={<Button size="sm" onClick={() => { setError(""); refresh(); }}>{ru ? "Обновить" : "Refresh"}</Button>}>{error}</Notice>}
    {!selected ? children : active ? <Entries key={JSON.stringify([selected, wallet, record])} wallet={wallet} record={record} showAll={() => select(selected)} list={active} token={token} lang={lang}
      refresh={refresh} deleted={() => { select(""); refresh(); }} /> : loaded ? <div className="space-y-2">
      <p role="status">{ru ? "Список недоступен." : "List unavailable."}</p>
      <Button size="sm" onClick={() => select("")}>{ru ? "К основным спискам" : "Back to default lists"}</Button>
    </div> : <p role="status">{ru ? "Загружаем список…" : "Loading list…"}</p>}
  </div>;
}

/** A new named list: its name and kind. Its button is secondary — the screen's main one adds an address. */
function NewListForm({ busy, lang, cancel, create }: { busy: boolean; lang: Lang; cancel: () => void; create: (name: string, category: NamedCategory) => Promise<void> }) {
  const ru = lang === "ru";
  const [category, setCategory] = useState<NamedCategory>("custom");
  return <form className={`${CARD} space-y-4`} onSubmit={event => {
    event.preventDefault();
    void create(String(new FormData(event.currentTarget).get("name") ?? ""), category);
  }}>
    <h2 className="type-h2">{ru ? "Новый список" : "New list"}</h2>
    <Field label={ru ? "Название списка" : "List name"} required>
      <Input className="w-full min-w-0" name="name" maxLength={80} disabled={busy} />
    </Field>
    <div className="space-y-2">
      <p className="text-sm font-bold">{ru ? "Тип списка" : "List type"}</p>
      <Choice name="category" label={ru ? "Тип списка" : "List type"} value={category} onChange={setCategory}
        options={namedCategories.map(value => ({ value, label: categories[value][lang] }))} />
    </div>
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={busy} className="max-sm:w-full">{ru ? "Создать список" : "Create list"}</Button>
      <Button variant="quiet" disabled={busy} className="max-sm:w-full" onClick={cancel}>{ru ? "Отмена" : "Cancel"}</Button>
    </div>
  </form>;
}

function Entries({ token, lang, list, refresh, deleted, wallet, record, showAll }: Props & { wallet: string; record?: string; showAll: () => void; list: NamedList; refresh: () => void; deleted: () => void }) {
  const ru = lang === "ru";
  const [search, setSearch] = useState({ query: "", page: 0 });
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
    void request<Page>(token, wallet ? { action: "walletEntry", list: listId, address: wallet, record } : { action: "search", list: listId, ...search }, controller.signal)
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
        setSearch({ query: "", page: 0 }); setDraft("");
        setNotice(ru ? `Добавлено · ${result.added}. Уже в списке · ${result.duplicates}` : `Added · ${result.added}. Already listed · ${result.duplicates}`);
      }
      setConfirm(undefined); setPage(undefined); setRevision(value => value + 1); refresh();
      return result.added;
    } catch (failure) { setError(personalListErrorText(failure, lang)); }
    finally { setBusy(false); }
  }

  const today = new Date().toISOString().slice(0, 10);
  return <section className="space-y-5" aria-label={list.name}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="type-h2 min-w-0 wrap-anywhere">{list.name}</h2>
        <Badge tone={CATEGORY_TONE[list.category]}>{categories[list.category][lang]}</Badge>
        <span className="type-meta text-ink-soft">{ru ? "записей" : "entries"} · {list.entries}</span>
      </div>
      <div className="ml-auto">
        {wallet ? <Button size="sm" onClick={showAll} disabled={busy}>{ru ? "Весь список" : "Show full list"}</Button>
          // Archiving is the dangerous step: it waits in «Ещё» and asks first.
          : <MoreMenu label={ru ? "Ещё" : "More"}>
            <Button variant="quiet" size="sm" className="text-danger-text!" disabled={busy} onClick={() => setConfirm("list")}>{ru ? "В архив…" : "Archive…"}</Button>
          </MoreMenu>}
      </div>
    </div>
    <ConfirmDialog open={confirm === "list"} busy={busy} cancelLabel={ru ? "Отмена" : "Cancel"}
      title={ru ? `Убрать список «${list.name}» в архив?` : `Archive “${list.name}”?`}
      confirmLabel={ru ? "Убрать в архив" : "Archive"}
      onCancel={() => setConfirm(undefined)} onConfirm={() => void change("delete")}>
      <p>{ru ? `Список уйдёт из выбора, его записи · ${list.entries} получат срок «по вчера» и перестанут совпадать. Строки не удаляются: запуск схемы, который их назвал, называет их и дальше.`
        : `The list leaves the choice, and its entries · ${list.entries} get the expiry mark “through yesterday” and stop matching. No row is removed: a scheme run that named one still names it.`}</p>
      {error && <p role="alert" className="mt-2 text-danger-text">{error}</p>}
    </ConfirmDialog>
    <ConfirmDialog open={Boolean(confirm && confirm !== "list")} busy={busy} cancelLabel={ru ? "Отмена" : "Cancel"}
      title={ru ? "Закончить срок записи?" : "End this entry?"}
      confirmLabel={ru ? "Закончить срок" : "End entry"}
      onCancel={() => setConfirm(undefined)} onConfirm={() => { if (confirm) void change("remove", { id: confirm }); }}>
      <p className="break-all font-mono text-sm">{page?.rows.find(row => row.id === confirm)?.value}</p>
      <p className="mt-2">{ru ? "Запись получит срок «по вчера» и перестанет совпадать. Строка остаётся: запуск схемы, который её назвал, называет её и дальше."
        : "The entry gets the expiry mark “through yesterday” and stops matching. The row stays: a scheme run that named it still names it."}</p>
      {error && <p role="alert" className="mt-2 text-danger-text">{error}</p>}
    </ConfirmDialog>
    {notice && <Notice kind="info" live>{notice}</Notice>}
    {error && <Notice kind="error" live action={<Button size="sm" onClick={() => filter({ ...search })}>{ru ? "Обновить" : "Refresh"}</Button>}>{error}</Notice>}
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.42fr)]">
      {!wallet && <aside aria-label={ru ? "Пополнить список" : "Add to the list"} className="min-w-0 space-y-4 lg:col-start-2 lg:row-start-1">
        <form className={`${CARD} space-y-4`} onSubmit={async event => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          const added = await change("add", { entry: { value: data.get("value"), reason: data.get("reason"), valid_until: data.get("date") || null } });
          if (added) form.reset();
        }}>
          <h3 className="type-h2">{ru ? "Добавить адрес" : "Add address"}</h3>
          <fieldset disabled={busy} className="space-y-4">
            <Field label={ru ? "Адрес TRON или Bitcoin" : "TRON or Bitcoin address"} required>
              <Input mono className="w-full min-w-0" autoComplete="off" spellCheck={false} name="value" maxLength={100} />
            </Field>
            <Field label={ru ? "Причина" : "Reason"} optionalLabel={ru ? "необязательно" : "optional"}><Input className="w-full min-w-0" name="reason" maxLength={500} /></Field>
            <Field label={ru ? "Действует по дату включительно (UTC)" : "Valid through (UTC, inclusive)"} optionalLabel={ru ? "необязательно" : "optional"}><Input type="date" className="w-full min-w-0" name="date" /></Field>
            <Button type="submit" variant="primary" fullWidth>{ru ? "Добавить в список" : "Add to list"}</Button>
          </fieldset>
        </form>
        <details className="group rounded-card border border-rule bg-surface px-5 shadow-card open:pb-5 sm:px-6 sm:open:pb-6">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 py-3 font-bold [&::-webkit-details-marker]:hidden">
            {ru ? "Импорт из CSV" : "Import from CSV"}<ChevronDown aria-hidden className="size-5 shrink-0 text-ink-soft group-open:rotate-180 motion-safe:transition-transform" /></summary>
          <div className="space-y-4">
            <Field label={ru ? "CSV-файл" : "CSV file"} hint={(ru ? "До 1000 строк. Адрес обязателен. Дата в формате ГГГГ-ММ-ДД. Колонки: " : "Up to 1,000 rows. Address required. Dates use YYYY-MM-DD. Columns: ") + "address, reason, network, valid_until"}>
              <Input type="file" accept=".csv,text/csv" disabled={busy} className="w-full" onChange={async event => {
                const file = event.target.files?.[0]; event.target.value = "";
                setPreview(undefined); setCsv("");
                if (!file) return;
                if (file.size > 500000) { setError(ru ? "Максимум 500 КБ." : "Maximum 500 KB."); return; }
                try { setCsv(await file.text()); } catch { setError(ru ? "Не удалось прочитать файл." : "Could not read file."); }
              }} />
            </Field>
            <Button size="sm" disabled={busy || !csv} onClick={() => void change("preview", { csv })}>{ru ? "Проверить CSV" : "Validate CSV"}</Button>
            {preview && <div className="space-y-2 border-t border-rule pt-4 text-sm">
              <p className="font-semibold">{ru ? "Готово" : "Ready"} · {preview.ready}</p>
              {preview.invalid.length ? <p className="text-warn-text">{ru ? "Ошибки в строках" : "Invalid rows"} · {preview.invalid.slice(0, 10).join(", ")}</p>
                : <Button size="sm" disabled={busy} onClick={() => void change("import", { csv })}>{ru ? "Импортировать" : "Import"}</Button>}
            </div>}
          </div>
        </details>
      </aside>}
      <div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-1">
        {wallet ? <p className="text-sm text-ink-soft">{ru ? "Запись кошелька" : "Wallet entry"} · {categories[list.category][lang]}</p>
          : <form className={`${CARD} flex flex-wrap items-end gap-3`} onSubmit={event => { event.preventDefault(); filter({ ...search, query: draft, page: 0 }); }}>
            <div className="min-w-0 flex-1 basis-56">
              <Field label={ru ? "Адрес или причина" : "Address or reason"}>
                <Input className="w-full min-w-0" maxLength={254} value={draft} onChange={event => setDraft(event.target.value)} />
              </Field>
            </div>
            <Button type="submit" className="max-sm:w-full">{ru ? "Найти" : "Search"}</Button>
          </form>}
        {wallet && page && !page.total && <p role="status">{ru ? "Запись удалена или недоступна." : "Entry removed or unavailable."}</p>}
        {!page && !error && <p role="status" className="text-sm text-ink-soft">{ru ? "Загрузка…" : "Loading…"}</p>}
        {page && (!wallet || page.total > 0) && <section aria-labelledby="named-entries" className={LIST_CARD}>
          <h3 id="named-entries" className="type-h2 mb-4">{wallet ? (ru ? "Запись" : "Entry") : `${ru ? "Найдено" : "Found"} · ${page.total}`}</h3>
          <DataTable caption={list.name} rows={page.rows} rowKey={row => row.id}
            empty={<p className="text-sm text-ink-soft">{search.query ? (ru ? "По этому запросу записей нет." : "No entries match this search.")
              : (ru ? "В списке пока нет адресов." : "The list has no addresses yet.")}</p>}
            columns={[
              { key: "address", header: ru ? "Адрес" : "Address", primary: true, render: row => <div className="min-w-0 space-y-1">
                <p className="font-mono text-sm break-all" translate="no">{row.value}</p>
                <p className="type-meta text-ink-soft">{chainLabel(row.chain)} · {fmtDateTime(row.created_at, lang)} UTC</p>
                {row.reason && <p className="type-small break-words">{row.reason}</p>}
                <Link className="link inline-flex min-h-11 items-center text-sm"
                  href={href("/address-history?" + new URLSearchParams({ address: row.value }), lang)}>{ru ? "Где встречался адрес" : "Where the address appears"}</Link>
              </div> },
              { key: "valid", header: ru ? "Срок" : "Expiry", render: row => !row.valid_until
                ? <span className="type-small text-ink-soft">{ru ? "без срока" : "no expiry"}</span>
                : row.valid_until < today ? <Badge>{ru ? "Срок истёк" : "Expired"}</Badge>
                  : <span className="type-small whitespace-nowrap">{ru ? "по" : "through"} {row.valid_until}</span> },
              { key: "actions", header: ru ? "Действия" : "Actions", align: "right", render: row => row.valid_until && row.valid_until < today ? <span className="text-ink-soft">—</span>
                : <Button variant="quiet" size="sm" className="text-danger-text!" disabled={busy} onClick={() => setConfirm(row.id)}>{ru ? "Закончить срок…" : "End entry…"}</Button> },
            ]} />
          {page.total > 20 && <div className="mt-4 flex gap-2">
            <Button size="sm" disabled={!search.page} onClick={() => filter({ ...search, page: search.page - 1 })}>{ru ? "Назад" : "Previous"}</Button>
            <Button size="sm" disabled={(search.page + 1) * 20 >= page.total} onClick={() => filter({ ...search, page: search.page + 1 })}>{ru ? "Дальше" : "Next"}</Button>
          </div>}
        </section>}
      </div>
    </div>
  </section>;
}
