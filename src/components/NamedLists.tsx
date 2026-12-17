"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { Lang } from "@/lib/i18n";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { fmtDateTime, href } from "@/lib/i18n";
import { namedCategories, type NamedEntry, type NamedList } from "@/lib/lists/named";
import { personalCategoryLabel } from "@/lib/lists/model";
import { requestNamedList as request, personalListErrorText } from "@/lib/lists/client";
import { chainLabel } from "@/lib/chains/chain";
import { Button } from "@/components/ui/Button";
import { Input, Select, Field } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { Disclosure } from "@/components/ui/Disclosure";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Plus } from "lucide-react";

const panel = "rounded-md border border-rule bg-surface space-y-3 p-4";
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
    <div className="flex flex-wrap items-end gap-2">
      <div className="min-w-0 max-w-full">
        <Field label={ru ? "Список" : "List"}>
          <Select className="w-full min-w-0" disabled={busy} value={selected} onChange={event => {
            select(event.target.value); setCreating(false); setError("");
          }}>
            <option value="">{ru ? "Основные списки адресов" : "Default address lists"}</option>
            {lists.map(list => <option value={list.id} key={list.id}>{list.name} · {categories[list.category][lang]} · {list.entries}</option>)}
          </Select>
        </Field>
      </div>
      <Button size="sm" disabled={busy} aria-expanded={creating} icon={<Plus aria-hidden className="size-4" />}
        onClick={() => { setCreating(!creating); setError(""); }}>{ru ? "Новый список" : "New list"}</Button>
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
      <div className="min-w-0 flex-1 basis-52"><Field label={ru ? "Название списка" : "List name"} required>
        <Input className="w-full min-w-0" name="name" maxLength={80} disabled={busy} />
      </Field></div>
      <Field label={ru ? "Тип списка" : "List type"}>
        <Select className="w-full min-w-0" name="category" defaultValue="custom" disabled={busy}>
          {namedCategories.map(type => <option value={type} key={type}>{categories[type][lang]}</option>)}
        </Select>
      </Field>
      <Button type="submit" variant="primary" size="sm" disabled={busy}>{ru ? "Создать список" : "Create list"}</Button>
      <Button size="sm" disabled={busy} onClick={() => setCreating(false)}>{ru ? "Отмена" : "Cancel"}</Button>
    </form>}
    {error && <Notice kind="error" live action={<Button size="sm" onClick={() => { setError(""); refresh(); }}>{ru ? "Обновить" : "Refresh"}</Button>}>{error}</Notice>}
    {!selected ? children : active ? <Entries key={JSON.stringify([selected, wallet, record])} wallet={wallet} record={record} showAll={() => select(selected)} list={active} token={token} lang={lang}
      refresh={refresh} deleted={() => { select(""); refresh(); }} /> : loaded ? <div className="space-y-2">
      <p role="status">{ru ? "Список недоступен." : "List unavailable."}</p>
      <Button size="sm" onClick={() => select("")}>{ru ? "К основным спискам" : "Back to default lists"}</Button>
    </div> : <p role="status">{ru ? "Загружаем список…" : "Loading list…"}</p>}
  </div>;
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

  return <section className="space-y-3" aria-label={list.name}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="min-w-0 break-words text-xl font-semibold">{list.name} · {list.entries}</h2>
      {wallet ? <Button size="sm" onClick={showAll} disabled={busy}>{ru ? "Весь список" : "Show full list"}</Button>
        : <Button size="sm" disabled={busy} onClick={() => setConfirm("list")}>{ru ? "В архив…" : "Archive…"}</Button>}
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
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.48fr)]">
      {!wallet && <aside className="min-w-0 space-y-3 lg:col-start-2 lg:row-start-1">
        <form className={panel} onSubmit={async event => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          const added = await change("add", { entry: { value: data.get("value"), reason: data.get("reason"), valid_until: data.get("date") || null } });
          if (added) form.reset();
        }}>
          <h3 className="font-semibold">{ru ? "Добавить адрес" : "Add address"}</h3>
          <fieldset disabled={busy} className="space-y-3 text-sm">
            <Field label={ru ? "Адрес TRON или Bitcoin" : "TRON or Bitcoin address"} required>
              <Input className="w-full min-w-0" autoComplete="off" spellCheck={false} name="value" maxLength={100} />
            </Field>
            <Field label={ru ? "Причина" : "Reason"} optionalLabel={ru ? "необязательно" : "optional"}><Input className="w-full min-w-0" name="reason" maxLength={500} /></Field>
            <Field label={ru ? "Действует по дату включительно (UTC)" : "Valid through (UTC, inclusive)"} optionalLabel={ru ? "необязательно" : "optional"}><Input type="date" className="w-full min-w-0" name="date" /></Field>
            <Button type="submit" variant="primary" size="sm">{ru ? "Добавить в список" : "Add to list"}</Button>
          </fieldset>
        </form>
        <Disclosure tone="panel" summary={ru ? "Импорт из CSV" : "Import from CSV"}><div className="space-y-3">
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
          {preview && <div className="space-y-2 text-sm">
            <p>{ru ? "Готово" : "Ready"} · {preview.ready}</p>
            {preview.invalid.length ? <p className="text-warn-text">{ru ? "Ошибки в строках" : "Invalid rows"} · {preview.invalid.slice(0,10).join(", ")}</p>
              : <Button size="sm" disabled={busy} onClick={() => void change("import", { csv })}>{ru ? "Импортировать" : "Import"}</Button>}
          </div>}
        </div></Disclosure>
      </aside>}
      <div className="min-w-0 space-y-3 lg:col-start-1 lg:row-start-1">
        {wallet ? <p className="text-sm text-ink-soft">{ru ? "Запись кошелька" : "Wallet entry"} · {categories[list.category][lang]}</p>
          : <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); filter({ ...search, query: draft, page: 0 }); }}>
          <Input aria-label={ru ? "Поиск в списке" : "Search list"} className="block w-full min-w-0 flex-1 basis-48" maxLength={254}
            value={draft} placeholder={ru ? "Адрес или причина…" : "Address or reason…"} onChange={event => setDraft(event.target.value)} />
          <Button type="submit" size="sm">{ru ? "Найти" : "Search"}</Button>
        </form>}
        {wallet && page && !page.total && <p role="status">{ru ? "Запись удалена или недоступна." : "Entry removed or unavailable."}</p>}
        {!page && !error && <p role="status">{ru ? "Загрузка…" : "Loading…"}</p>}
        {page && !wallet && <p className="text-sm text-ink-soft">{ru ? "Найдено" : "Found"} · {page.total}</p>}
        {!!page?.rows.length && <ul className="rounded-md border border-rule bg-surface divide-y divide-rule px-4">{page.rows.map(row => <li key={row.id} className="space-y-2 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1 basis-44">
              <p className="break-all font-mono text-sm">{row.value}</p>
              <p className="text-xs text-ink-soft">{chainLabel(row.chain)} · {fmtDateTime(row.created_at, lang)} UTC</p>
            </div>
            {!(row.valid_until && row.valid_until < new Date().toISOString().slice(0, 10))
              && <Button size="sm" disabled={busy} onClick={() => setConfirm(row.id)}>{ru ? "Закончить срок…" : "End entry…"}</Button>}
          </div>
          <Link className="link inline-flex min-h-11 items-center text-sm"
            href={href("/address-history?" + new URLSearchParams({ address: row.value }), lang)}>{ru ? "Где встречался адрес" : "Where the address appears"}</Link>
          {row.reason && <p className="break-words text-sm">{row.reason}</p>}
          {row.valid_until && <p className="text-xs text-ink-soft">{row.valid_until < new Date().toISOString().slice(0,10) ? (ru ? "Срок истёк" : "Expired") : (ru ? "Действует по" : "Valid through")} · {row.valid_until} UTC</p>}
        </li>)}</ul>}
        {page && page.total > 20 && <div className="flex gap-2">
          <Button size="sm" disabled={!search.page} onClick={() => filter({ ...search, page: search.page - 1 })}>{ru ? "Назад" : "Previous"}</Button>
          <Button size="sm" disabled={(search.page + 1) * 20 >= page.total} onClick={() => filter({ ...search, page: search.page + 1 })}>{ru ? "Дальше" : "Next"}</Button>
        </div>}
      </div>
    </div>
  </section>;
}
