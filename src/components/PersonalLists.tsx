"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { personalSourceUrl } from "@/lib/entities/model";
import { fmtDate, href, type Lang } from "@/lib/i18n";
import { PersonalListError, personalListErrorText, postPersonalList } from "@/lib/lists/client";
import {
  emptyPersonalFields, personalCategories, personalCategoryLabel, personalLimits,
  type PersonalCategory, type PersonalCsvPreview, type PersonalEntry, type PersonalFields, type PersonalPage,
} from "@/lib/lists/model";
import { downloadBlob } from "@/lib/browser/download";
import { chainLabel } from "@/lib/chains/chain";
import { ownerFetch } from "@/lib/api/client";
import { ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { Input, Select, Textarea, Field } from "@/components/ui/Field";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Notice } from "@/components/ui/Notice";
import { Tabs } from "@/components/ui/Tabs";
import { Choice } from "@/programs/graph/Choice";

/** A card of «Стеклянный пульт»: white, radius 18, a rule border and a soft shadow. */
const CARD = "rounded-card border border-rule bg-surface p-5 shadow-card sm:p-6";
/** A list is a card from 640 px up; on a phone its rows are the cards (no card inside a card). */
const LIST_CARD = "sm:rounded-card sm:border sm:border-rule sm:bg-surface sm:p-6 sm:shadow-card";
/** Blocked addresses read red, trusted ones green: the colour repeats the word of the pill. */
const CATEGORY_TONE = { blacklist: "danger", trusted: "safe" } as const;
const initialQuery = { q: "", chain: "all", category: "all", page: 0 };
type Editor = { action: "add"; address?: string; category?: PersonalCategory } | { action: "edit"; entry: PersonalEntry };

/**
 * Списки → «Мои списки», основные списки (раскладка 17.12): сегменты «Все · Чёрный список · Доверенные» с числами, поиск и
 * таблица адресов; справа — «Добавить адрес» (единственная главная кнопка), форма метки и загрузка CSV.
 */
export function PersonalLists({ token, lang, entryId, initialAddress }: { token: string; lang: Lang; entryId?: string; initialAddress?: string }) {
  const ru = lang === "ru";
  const [draft, setDraft] = useState(initialQuery);
  const [search, setSearch] = useState(initialQuery);
  const [editor, setEditor] = useState<Editor | undefined>(() => initialAddress && !entryId ? { action: "add", address: initialAddress } : undefined);
  const [removing, setRemoving] = useState<PersonalEntry>();
  const [removingBusy, setRemovingBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [removeError, setRemoveError] = useState("");
  const [revision, setRevision] = useState(0);
  const listPath = entryId ? `entry=${encodeURIComponent(entryId)}`
    : new URLSearchParams({ ...search, counts: "1", page: String(search.page) }).toString();
  const requestKey = `${listPath}:${revision}`;
  const [response, setResponse] = useState<{ key: string; result?: PersonalPage }>();
  const loading = response?.key !== requestKey;
  const result = loading ? undefined : response.result;
  const rows = result?.rows;
  const today = new Date().toISOString().slice(0, 10);

  useEffect(() => {
    const controller = new AbortController();
    void ownerFetch(`/api/lists?${listPath}`, token, { signal: controller.signal }).then(async reply => {
      if (!reply.ok) throw new Error("List unavailable");
      const result: PersonalPage = await reply.json();
      if (!controller.signal.aborted) setResponse({ key: requestKey, result });
    }).catch(() => { if (!controller.signal.aborted) setResponse({ key: requestKey }); });
    return () => controller.abort();
  }, [requestKey, listPath, token]);

  function refresh() { setRevision(value => value + 1); }

  function resetSearch(category = search.category) {
    const next = { ...initialQuery, category };
    setDraft(next);
    setSearch(next);
    refresh();
  }

  async function removeEntry() {
    if (!removing || removingBusy) return;
    setRemovingBusy(true);
    setRemoveError("");
    setNotice("");
    try {
      await postPersonalList(token, { action: "remove", id: removing.id, updatedAt: removing.updated_at });
      setRemoving(undefined);
      setNotice(ru ? "Метка убрана из списка." : "Label removed from the list.");
      if (!entryId && rows?.length === 1 && search.page > 0) setSearch({ ...search, page: search.page - 1 });
      refresh();
    } catch (error) {
      setRemoveError(personalListErrorText(error, lang));
      if (error instanceof PersonalListError && ["conflict", "not_found"].includes(error.message)) refresh();
    } finally { setRemovingBusy(false); }
  }

  const counts = result?.counts;
  const filtered = Boolean(search.q || search.category !== "all" || search.chain !== "all");
  return <section className="space-y-5" id="personal-lists">
    {!entryId && <Tabs label={ru ? "Личные списки адресов" : "Personal address lists"} current={search.category}
      onSelect={category => { setSearch({ ...search, category, page: 0 }); setDraft({ ...draft, category }); }}
      items={(["all", ...personalCategories] as const).map(category => ({ id: category,
        label: category === "all" ? (ru ? "Все списки" : "All lists") : personalCategoryLabel[category][lang],
        count: category === "all" ? counts && counts.blacklist + counts.trusted : counts?.[category] }))} />}
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.42fr)]">
      <aside aria-label={ru ? "Управление списком" : "List actions"} className="min-w-0 space-y-4 lg:col-start-2 lg:row-start-1">
        {entryId ? <Link className="-ml-3 inline-flex min-h-11 items-center gap-2 rounded-full pr-4 pl-3 text-sm font-bold hover:bg-surface-2" href={href("/lists", lang)}>
          <span aria-hidden>←</span>{ru ? "К полному списку" : "Back to all entries"}</Link>
          // While the label form is open, its «Сохранить метку» is the one main button.
          : !editor && <Button variant="primary" className="max-sm:w-full" onClick={() => {
            setEditor({ action: "add", category: search.category === "trusted" ? "trusted" : "blacklist" }); setNotice(""); setRemoving(undefined);
          }}>{ru ? "Добавить адрес" : "Add address"}</Button>}
        {editor && <ListEntryEditor key={editor.action === "edit" ? editor.entry.id : "new"} editor={editor} token={token} lang={lang}
          cancel={() => setEditor(undefined)} saved={category => {
            if (editor.action === "add") resetSearch(search.category === "all" ? "all" : category);
            else refresh();
            setNotice(ru ? "Метка сохранена." : "Label saved.");
            setEditor(current => current === editor ? undefined : current);
          }} />}
        {!entryId && <CsvListImport token={token} lang={lang} imported={resetSearch} />}
      </aside>
      <div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-1">
        {!entryId && <form className={`${CARD} grid grid-cols-2 items-end gap-4 xl:grid-cols-[minmax(0,1fr)_11rem_auto]`}
          onSubmit={event => { event.preventDefault(); setSearch({ ...draft, q: draft.q.trim(), page: 0 }); refresh(); }}>
          <div className="col-span-2 min-w-0 xl:col-span-1">
            <Field label={ru ? "Адрес, метка или причина" : "Address, label or reason"}>
              <Input className="w-full" value={draft.q} maxLength={120} autoComplete="off" spellCheck={false} onChange={event => setDraft({ ...draft, q: event.target.value })} />
            </Field>
          </div>
          <div className="min-w-0">
            <Field label={ru ? "Сеть" : "Network"}>
              <Select className="w-full" value={draft.chain} onChange={event => setDraft({ ...draft, chain: event.target.value })}>
                <option value="all">{ru ? "Все сети" : "All networks"}</option>
                <option value="tron">TRON</option><option value="bitcoin">Bitcoin</option>
              </Select>
            </Field>
          </div>
          <Button type="submit">{ru ? "Найти" : "Search"}</Button>
        </form>}
        {notice && <p role="status" className="text-sm text-ink">{notice}</p>}
        {loading && <p role="status" className="text-sm text-ink-soft">{ru ? "Загружаем списки…" : "Loading lists…"}</p>}
        {!loading && !result && <Notice kind="error" live title={ru ? "Списки не загрузились" : "Lists did not load"}
          action={<Button size="sm" onClick={refresh}>{ru ? "Повторить" : "Retry"}</Button>}>
          {ru ? "Ваши метки не изменились. Повторите загрузку." : "Your labels are unchanged. Try loading again."}
        </Notice>}
        {rows && <section aria-labelledby="personal-entries" className={LIST_CARD}>
          <h2 id="personal-entries" className="type-h2 mb-4">{entryId ? (ru ? "Запись списка" : "List entry") : `${ru ? "Адреса" : "Addresses"} · ${result?.total ?? rows.length}`}</h2>
          <DataTable caption={ru ? "Адреса в личных списках" : "Addresses in personal lists"} rows={rows} rowKey={entry => entry.id}
            empty={<p className="text-sm text-ink-soft">{entryId ? (ru ? "Запись недоступна." : "The entry is unavailable.")
              : filtered ? (ru ? "По этим условиям адресов нет." : "No addresses match these filters.")
                : (ru ? "Здесь появятся добавленные вами адреса." : "Addresses you add will appear here.")}</p>}
            columns={[
              { key: "label", header: ru ? "Метка и адрес" : "Label and address", primary: true, render: entry => {
                const evidence = personalSourceUrl(entry.source);
                return <div className="min-w-0 space-y-1">
                  <p className="font-semibold wrap-anywhere">{entry.label}</p>
                  <p className="font-mono text-xs break-all text-ink-soft" translate="no">{entry.address}</p>
                  <p className="type-meta text-ink-soft">{chainLabel(entry.chain)} · {ru ? "обновлено" : "updated"} {fmtDate(Date.parse(entry.updated_at), lang)}</p>
                  {entry.reason && <p className="type-small whitespace-pre-wrap break-words">{entry.reason}</p>}
                  {entry.source && <p className="type-small break-words text-ink-soft">{ru ? "Источник" : "Source"} · {evidence
                    ? <a className="link" href={evidence} target="_blank" rel="noreferrer">{entry.source}</a> : entry.source}</p>}
                  {entryId && <Link className="link inline-flex min-h-11 items-center text-sm" href={href(`/entities?${new URLSearchParams({ address: entry.address })}`, lang)}>
                    {ru ? "Проверка метки и история" : "Label review and history"}
                  </Link>}
                </div>;
              } },
              { key: "list", header: ru ? "Список" : "List", render: entry => <Badge tone={CATEGORY_TONE[entry.category]}>{personalCategoryLabel[entry.category][lang]}</Badge> },
              { key: "valid", header: ru ? "Срок" : "Expiry", render: entry => !entry.valid_until
                ? <span className="type-small text-ink-soft">{ru ? "без срока" : "no expiry"}</span>
                : entry.valid_until < today ? <Badge>{ru ? "Срок истёк" : "Expired"}</Badge>
                  : <span className="type-small whitespace-nowrap">{ru ? "по" : "through"} {entry.valid_until}</span> },
              { key: "actions", header: ru ? "Действия" : "Actions", align: "right", render: entry => <div className="flex justify-end gap-1 whitespace-nowrap">
                <Button variant="quiet" size="sm" disabled={removingBusy} aria-label={`${ru ? "Изменить" : "Edit"} · ${entry.label}`}
                  onClick={() => { setEditor({ action: "edit", entry }); setNotice(""); setRemoving(undefined); }}>{ru ? "Изменить" : "Edit"}</Button>
                <Button variant="quiet" size="sm" className="text-danger-text!" disabled={removingBusy} aria-label={`${ru ? "Убрать" : "Remove"} · ${entry.label}`}
                  onClick={() => { setRemoving(entry); setRemoveError(""); setEditor(undefined); }}>{ru ? "Убрать…" : "Remove…"}</Button>
              </div> },
            ]} />
          {!entryId && result && (search.page > 0 || result.more) && <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button size="sm" disabled={search.page === 0} onClick={() => setSearch({ ...search, page: search.page - 1 })}>{ru ? "Назад" : "Previous"}</Button>
            <span className="type-meta text-ink-soft">{ru ? "Страница" : "Page"} {search.page + 1}</span>
            <Button size="sm" disabled={!result.more} onClick={() => setSearch({ ...search, page: search.page + 1 })}>{ru ? "Дальше" : "Next"}</Button>
          </div>}
        </section>}
        <ConfirmDialog open={Boolean(removing)} busy={removingBusy} cancelLabel={ru ? "Отмена" : "Cancel"}
          title={ru ? "Убрать метку из личного списка?" : "Remove this label from your personal list?"}
          confirmLabel={ru ? "Убрать метку" : "Remove label"}
          onCancel={() => setRemoving(undefined)} onConfirm={() => void removeEntry()}>
          <p className="break-words">{removing?.label}</p>
          <p className="break-all font-mono text-sm text-ink-soft">{removing?.address}</p>
          {removeError && <p role="alert" className="mt-2 text-danger-text">{removeError}</p>}
        </ConfirmDialog>
      </div>
    </div>
  </section>;
}

function ListEntryEditor({ editor, token, lang, cancel, saved }: {
  editor: Editor; token: string; lang: Lang; cancel: () => void; saved: (category: PersonalCategory) => void;
}) {
  const ru = lang === "ru";
  const entry = editor.action === "edit" ? editor.entry : undefined;
  const [address, setAddress] = useState(editor.action === "add" ? editor.address ?? "" : "");
  const [fields, setFields] = useState<PersonalFields>(entry
    ? { category: entry.category, label: entry.label, reason: entry.reason, source: entry.source, valid_until: entry.valid_until } : { ...emptyPersonalFields, category: editor.action === "add" && editor.category ? editor.category : emptyPersonalFields.category });
  const [error, setError] = useState("");
  const [existing, setExisting] = useState<string>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { form.current?.scrollIntoView({ block: "nearest" }); }, []);

  async function submit() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setExisting(undefined);
    try {
      await postPersonalList(token, entry
        ? { action: "edit", id: entry.id, updatedAt: entry.updated_at, fields }
        : { action: "add", address, fields });
      saved(fields.category);
    } catch (failure) {
      setError(personalListErrorText(failure, lang));
      if (failure instanceof PersonalListError) setExisting(failure.entryId ?? (failure.message === "conflict" ? entry?.id : undefined));
    } finally { setBusy(false); running.current = false; }
  }

  return <form ref={form} className={`${CARD} scroll-mt-24 space-y-4`} onSubmit={event => { event.preventDefault(); void submit(); }}>
    <h2 className="type-h2">{entry ? (ru ? "Изменить метку" : "Edit label") : (ru ? "Новая метка адреса" : "New address label")}</h2>
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      {entry ? <p className="break-all font-mono text-xs text-ink-soft" translate="no">{chainLabel(entry.chain)} · {entry.address}</p>
        : <Field label={ru ? "Адрес TRON или Bitcoin" : "TRON or Bitcoin address"} required>
          <Input mono className="w-full" maxLength={100} autoComplete="off" spellCheck={false}
            value={address} onChange={event => setAddress(event.target.value)} />
        </Field>}
      <div className="space-y-2">
        <p className="text-sm font-bold">{ru ? "Список" : "List"}</p>
        <Choice name="category" label={ru ? "Тип списка" : "List type"} value={fields.category} onChange={category => setFields({ ...fields, category })}
          options={personalCategories.map(value => ({ value, label: personalCategoryLabel[value][lang] }))} />
      </div>
      <Field label={ru ? "Метка" : "Label"} required>
        <Input className="w-full" maxLength={personalLimits.label} value={fields.label} onChange={event => setFields({ ...fields, label: event.target.value })} />
      </Field>
      <Field label={ru ? "Действует по дату включительно (UTC)" : "Valid through (UTC, inclusive)"} optionalLabel={ru ? "необязательно" : "optional"}>
        <Input className="w-full" type="date" value={fields.valid_until ?? ""} onChange={event => setFields({ ...fields, valid_until: event.target.value || null })} />
      </Field>
      <Field label={ru ? "Причина" : "Reason"} optionalLabel={ru ? "необязательно" : "optional"}>
        <Textarea className="w-full" rows={2} maxLength={personalLimits.reason} value={fields.reason} onChange={event => setFields({ ...fields, reason: event.target.value })} />
      </Field>
      <Field label={ru ? "Источник или ссылка" : "Source or link"} optionalLabel={ru ? "необязательно" : "optional"}>
        <Input className="w-full" maxLength={personalLimits.source} spellCheck={false} value={fields.source} onChange={event => setFields({ ...fields, source: event.target.value })} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" className="max-sm:w-full">{ru ? "Сохранить метку" : "Save label"}</Button>
        <Button className="max-sm:w-full" onClick={cancel}>{ru ? "Отмена" : "Cancel"}</Button>
      </div>
    </fieldset>
    {error && <Notice kind="error" live>{error}</Notice>}
    {existing && <Link className="link inline-flex min-h-11 items-center text-sm" href={href(`/lists?entry=${existing}`, lang)}
      onClick={cancel}>{ru ? "Открыть запись" : "Open entry"}</Link>}
  </form>;
}

function CsvListImport({ token, lang, imported }: { token: string; lang: Lang; imported: () => void }) {
  const ru = lang === "ru";
  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState<PersonalCsvPreview>();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  function readTemplate() {
    downloadBlob(new Blob([
      "address,chain,category,label,reason,source,valid_until\n1BoatSLRHtKNngkdXEeobR76b53LETtpyT,bitcoin,blacklist,Example only,Replace this sample,Personal note,\n",
    ], { type: "text/csv;charset=utf-8" }), "personal-addresses-template.csv");
  }

  async function action(kind: "preview" | "import") {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      if (kind === "preview") setPreview(await postPersonalList<PersonalCsvPreview>(token, { action: kind, csv }));
      else {
        const result = await postPersonalList<{ imported: number }>(token, { action: kind, csv });
        setPreview(undefined);
        setCsv("");
        setStatus(ru ? `Добавлено или обновлено: ${result.imported}.` : `Added or updated: ${result.imported}.`);
        imported();
      }
    } catch (error) { setError(personalListErrorText(error, lang)); }
    finally { setBusy(false); running.current = false; }
  }

  return <details className="group rounded-card border border-rule bg-surface px-5 shadow-card open:pb-5 sm:px-6 sm:open:pb-6">
    <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 py-3 font-bold [&::-webkit-details-marker]:hidden">
      {ru ? "Загрузка CSV" : "CSV upload"}<ChevronDown aria-hidden className="size-5 shrink-0 text-ink-soft group-open:rotate-180 motion-safe:transition-transform" /></summary>
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <p className="type-small text-ink-soft">{ru
        ? "UTF-8, запятая или точка с запятой. Обязательные колонки address и label. До 1000 строк за загрузку и 5000 активных адресов. Столбец valid_until задаёт последний день действия в UTC (ГГГГ-ММ-ДД). Пустое значение снимает срок, отсутствие столбца сохраняет прежний срок."
        : "UTF-8, comma or semicolon. Required columns are address and label. Up to 1,000 rows per upload and 5,000 active addresses. The optional valid_until column sets the last UTC day (YYYY-MM-DD). A blank value clears expiry. Omit the column to keep the existing date."}</p>
      <Button variant="quiet" size="sm" className="-ml-3" onClick={readTemplate}>{ru ? "Скачать шаблон CSV" : "Download CSV template"}</Button>
      <Field label={ru ? "Файл CSV" : "CSV file"}>
        <Input type="file" className="w-full text-sm file:mr-2 file:rounded file:border-0 file:bg-surface-2 file:px-2 file:py-1 file:text-ink" accept=".csv,text/csv" onChange={async event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setPreview(undefined);
          setStatus("");
          setError("");
          setCsv("");
          if (file.size > personalLimits.csv) { setError(ru ? "Максимум 500 КБ." : "Maximum 500 KB."); return; }
          try { setCsv(await file.text()); }
          catch { setError(ru ? "Не удалось прочитать CSV." : "Could not read the CSV."); }
        }} />
      </Field>
      <Field label={ru ? "Содержимое CSV" : "CSV contents"}>
        <Textarea className="w-full font-mono" rows={4} value={csv} maxLength={personalLimits.csv} spellCheck={false}
          onChange={event => { setCsv(event.target.value); setPreview(undefined); setStatus(""); }} />
      </Field>
      {/* The screen keeps one main button, «Добавить адрес»: the steps of the upload are secondary. */}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!csv.trim()} onClick={() => void action("preview")}>{ru ? "Проверить CSV" : "Validate CSV"}</Button>
        {preview && <Button size="sm" disabled={!!preview.errors.length || !preview.rows.length}
          onClick={() => void action("import")}>{ru ? "Добавить в списки" : "Import into lists"}</Button>}
      </div>
    </fieldset>
    {error && <div className="mt-3"><Notice kind="error" live>{error}</Notice></div>}
    {status && <p role="status" className="mt-3 text-sm text-ink">{status}</p>}
    {preview && <div className="mt-4 space-y-1 border-t border-rule pt-4 text-sm">
      <p className="font-semibold">{ru ? "Готово" : "Ready"} · {preview.rows.length} / {ru ? "дубли" : "duplicates"} · {preview.duplicates} / {ru ? "ошибки" : "errors"} · {preview.errors.length}</p>
      {preview.errors.slice(0, 10).map(item => <p className="text-warn-text" key={item.row}>{ru ? "Строка" : "Row"} {item.row} · {item.message}</p>)}
      {preview.rows.slice(0, 10).map(item => <p className="break-all" key={item.address}>{personalCategoryLabel[item.category][lang]} · {item.label} · {item.address}</p>)}
    </div>}
  </details>;
}
