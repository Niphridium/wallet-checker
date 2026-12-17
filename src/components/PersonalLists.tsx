"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type RefObject } from "react";
import { personalSourceUrl } from "@/lib/entities/model";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { PersonalListError, personalListErrorText, postPersonalList } from "@/lib/lists/client";
import {
  emptyPersonalFields, personalCategories, personalCategoryLabel, personalLimits,
  type PersonalCategory, type PersonalCsvPreview, type PersonalEntry, type PersonalFields, type PersonalPage,
} from "@/lib/lists/model";
import { downloadBlob } from "@/lib/browser/download";
import { chainLabel } from "@/lib/chains/chain";
import { ownerFetch } from "@/lib/api/client";
import { Button } from "@/components/ui/Button";
import { Input, Select, Textarea, Field } from "@/components/ui/Field";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Notice } from "@/components/ui/Notice";

const panel = "rounded-md border border-rule bg-surface p-4 sm:p-5";
const initialQuery = { q: "", chain: "all", category: "all", page: 0 };
type Editor = { action: "add"; address?: string; category?: PersonalCategory } | { action: "edit"; entry: PersonalEntry };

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
  const importPanel = useRef<HTMLDetailsElement>(null);
  const listPath = entryId ? `entry=${encodeURIComponent(entryId)}`
    : new URLSearchParams({ ...search, counts: "1", page: String(search.page) }).toString();
  const requestKey = `${listPath}:${revision}`;
  const [response, setResponse] = useState<{ key: string; result?: PersonalPage }>();
  const loading = response?.key !== requestKey;
  const result = loading ? undefined : response.result;
  const rows = result?.rows;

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

  return <section className="space-y-4" id="personal-lists">
    <p className="text-sm text-ink-soft">{ru
      ? "Метки видны только вам. Они дополняют проверку адреса и сохраняются в ваших отчётах."
      : "Only you can see these labels. They add context to your checks and appear in your saved reports."}</p>
    {!entryId && <div className="flex flex-wrap gap-2 border-b border-rule pb-3" role="group" aria-label={ru ? "Личные списки адресов" : "Personal address lists"}>
      {(["all", ...personalCategories] as const).map(category => {
        const counts = result?.counts;
        const count = category === "all" ? counts && counts.blacklist + counts.trusted : counts?.[category];
        return <Button key={category} size="sm" aria-pressed={search.category === category}
          className="aria-pressed:border-brand aria-pressed:bg-brand/10 aria-pressed:text-brand"
          onClick={() => {
            setSearch({ ...search, category, page: 0 });
            setDraft({ ...draft, category });
          }}>
          {category === "all" ? (ru ? "Все списки" : "All lists") : personalCategoryLabel[category][lang]}
          {count !== undefined && <span className="font-mono text-xs">{count}</span>}
        </Button>;
      })}
    </div>}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.48fr)]">
      <aside aria-label={ru ? "Управление списком" : "List actions"} className="min-w-0 space-y-3 lg:col-start-2 lg:row-start-1">
    {entryId ? <Link className="link inline-flex min-h-11 items-center" href={href("/lists", lang)}>{ru ? "К полному списку" : "Back to all entries"}</Link>
      : <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" size="sm" onClick={() => { setEditor({ action: "add", category: search.category === "trusted" ? "trusted" : "blacklist" }); setNotice(""); setRemoving(undefined); }}>
          {ru ? "Добавить адрес" : "Add address"}
        </Button>
        <Button size="sm" onClick={() => {
          if (!importPanel.current) return;
          importPanel.current.open = true;
          importPanel.current.scrollIntoView({ block: "start" });
        }}>{ru ? "Импорт CSV" : "CSV import"}</Button>
      </div>}
    {editor && <ListEntryEditor key={editor.action === "edit" ? editor.entry.id : "new"} editor={editor} token={token} lang={lang}
      cancel={() => setEditor(undefined)} saved={category => {
        if (editor.action === "add") resetSearch(search.category === "all" ? "all" : category);
        else refresh();
        setNotice(ru ? "Метка сохранена." : "Label saved.");
        setEditor(current => current === editor ? undefined : current);
      }} />}
    {!entryId && <CsvListImport token={token} lang={lang} imported={resetSearch} details={importPanel} />}
      </aside>
      <div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-1">
    {!entryId && <form className={`${panel} grid grid-cols-2 items-end gap-3 xl:grid-cols-[minmax(0,1fr)_auto_auto]`}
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
      <Button type="submit" size="sm" className="col-span-2 xl:col-span-1">{ru ? "Найти" : "Search"}</Button>
    </form>}
    {notice && <p role="status" className="text-sm text-brand">{notice}</p>}
    {loading && <p role="status" className="text-sm text-ink-soft">{ru ? "Загружаем списки…" : "Loading lists…"}</p>}
    {!loading && !result && <Notice kind="error" live title={ru ? "Списки не загрузились" : "Lists did not load"}
      action={<Button size="sm" onClick={refresh}>{ru ? "Повторить" : "Retry"}</Button>}>
      {ru ? "Ваши метки не изменились. Повторите загрузку." : "Your labels are unchanged. Try loading again."}
    </Notice>}
    {rows && !rows.length && <p className={`${panel} text-sm text-ink-soft`}>{entryId
      ? (ru ? "Запись недоступна." : "The entry is unavailable.") : search.q || search.category !== "all" || search.chain !== "all"
        ? (ru ? "По этим условиям адресов нет." : "No addresses match these filters.")
        : (ru ? "Здесь появятся добавленные вами адреса." : "Addresses you add will appear here.")}</p>}
    {!entryId && !!rows?.length && <p className="text-sm text-ink-soft">{ru ? "Найдено" : "Found"} · {result?.total ?? rows.length}</p>}
    {!!rows?.length && <ul className="rounded-md border border-rule bg-surface divide-y divide-rule px-4">{rows.map(entry => {
      const evidence = personalSourceUrl(entry.source);
      return <li key={entry.id} className="py-4">
        <div className="flex flex-wrap justify-between gap-3">
          <div className="min-w-0 flex-1 basis-48">
            <p className="break-words text-sm font-semibold">{entry.label}</p>
            <p className="mt-1 break-all font-mono text-xs">{entry.address}</p>
            <p className="mt-1 text-xs text-ink-soft">
              {chainLabel(entry.chain)} · {personalCategoryLabel[entry.category][lang]} · {fmtDateTime(entry.updated_at, lang)} UTC
            </p>
            {entry.valid_until && <p className="mt-1 text-xs text-ink-soft">
              {entry.valid_until < new Date().toISOString().slice(0, 10) ? (ru ? "Срок истёк" : "Expired") : (ru ? "Действует по" : "Valid through")} · {entry.valid_until} UTC
            </p>}
            {entry.reason && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{entry.reason}</p>}
            {entry.source && <p className="mt-1 break-words text-xs text-ink-soft">{ru ? "Источник" : "Source"} · {evidence
              ? <a className="link" href={evidence} target="_blank" rel="noreferrer">{entry.source}</a> : entry.source}</p>}
            {entryId && <Link className="link mt-2 inline-flex min-h-11 items-center text-sm" href={href(`/entities?${new URLSearchParams({ address: entry.address })}`, lang)}>
              {ru ? "Проверка метки и история" : "Label review and history"}
            </Link>}
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <Button size="sm" disabled={removingBusy} aria-label={`${ru ? "Редактировать" : "Edit"} · ${entry.label}`}
              onClick={() => { setEditor({ action: "edit", entry }); setNotice(""); setRemoving(undefined); }}>{ru ? "Редактировать" : "Edit"}</Button>
            <Button size="sm" disabled={removingBusy} aria-label={`${ru ? "Убрать" : "Remove"} · ${entry.label}`}
              onClick={() => { setRemoving(entry); setRemoveError(""); setEditor(undefined); }}>{ru ? "Убрать…" : "Remove…"}</Button>
          </div>
        </div>
      </li>;
    })}</ul>}
    <ConfirmDialog open={Boolean(removing)} busy={removingBusy} cancelLabel={ru ? "Отмена" : "Cancel"}
      title={ru ? "Убрать метку из личного списка?" : "Remove this label from your personal list?"}
      confirmLabel={ru ? "Убрать метку" : "Remove label"}
      onCancel={() => setRemoving(undefined)} onConfirm={() => void removeEntry()}>
      <p className="break-words">{removing?.label}</p>
      <p className="break-all font-mono text-sm text-ink-soft">{removing?.address}</p>
      {removeError && <p role="alert" className="mt-2 text-danger-text">{removeError}</p>}
    </ConfirmDialog>
    {!entryId && result && (search.page > 0 || result.more) && <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" disabled={search.page === 0} onClick={() => setSearch({ ...search, page: search.page - 1 })}>{ru ? "Назад" : "Previous"}</Button>
      <span className="text-sm text-ink-soft">{ru ? "Страница" : "Page"} {search.page + 1}</span>
      <Button size="sm" disabled={!result.more} onClick={() => setSearch({ ...search, page: search.page + 1 })}>{ru ? "Дальше" : "Next"}</Button>
    </div>}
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

  return <form ref={form} className={`${panel} scroll-mt-20 space-y-3`} onSubmit={event => { event.preventDefault(); void submit(); }}>
    <h2 className="text-lg font-semibold">{entry ? (ru ? "Редактировать метку" : "Edit label") : (ru ? "Новая метка адреса" : "New address label")}</h2>
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      {entry ? <p className="break-all font-mono text-xs text-ink-soft">{chainLabel(entry.chain)} · {entry.address}</p>
        : <Field label={ru ? "Адрес TRON или Bitcoin" : "TRON or Bitcoin address"} required>
          <Input mono className="w-full" maxLength={100} autoComplete="off" spellCheck={false}
            value={address} onChange={event => setAddress(event.target.value)} />
        </Field>}
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
        <Field label={ru ? "Метка" : "Label"} required>
          <Input className="w-full" maxLength={personalLimits.label} value={fields.label} onChange={event => setFields({ ...fields, label: event.target.value })} />
        </Field>
        <Field label={ru ? "Тип списка" : "List type"}>
          <Select className="w-full" value={fields.category} onChange={event => setFields({ ...fields, category: event.target.value as PersonalCategory })}>
            {personalCategories.map(value => <option key={value} value={value}>{personalCategoryLabel[value][lang]}</option>)}
          </Select>
        </Field>
      </div>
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
        <Button type="submit" variant="primary" size="sm">{ru ? "Сохранить метку" : "Save label"}</Button>
        <Button size="sm" onClick={cancel}>{ru ? "Отмена" : "Cancel"}</Button>
      </div>
    </fieldset>
    {error && <Notice kind="error" live>{error}</Notice>}
    {existing && <Link className="link inline-flex min-h-11 items-center text-sm" href={href(`/lists?entry=${existing}`, lang)}
      onClick={cancel}>{ru ? "Открыть запись" : "Open entry"}</Link>}
  </form>;
}

function CsvListImport({ token, lang, imported, details }: {
  token: string; lang: Lang; imported: () => void; details: RefObject<HTMLDetailsElement | null>;
}) {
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

  return <details ref={details} className="scroll-mt-20 rounded-md border border-rule bg-surface px-4 open:pb-4 sm:px-5 sm:open:pb-5">
    <summary className="min-h-11 cursor-pointer py-3 font-semibold">{ru ? "Загрузка CSV" : "CSV upload"}</summary>
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      <p className="text-xs text-ink-soft">{ru
        ? "UTF-8, запятая или точка с запятой. Обязательные колонки address и label. До 1000 строк за загрузку и 5000 активных адресов. Столбец valid_until задаёт последний день действия в UTC (ГГГГ-ММ-ДД). Пустое значение снимает срок, отсутствие столбца сохраняет прежний срок."
        : "UTF-8, comma or semicolon. Required columns are address and label. Up to 1,000 rows per upload and 5,000 active addresses. The optional valid_until column sets the last UTC day (YYYY-MM-DD). A blank value clears expiry. Omit the column to keep the existing date."}</p>
      <Button size="sm" onClick={readTemplate}>{ru ? "Скачать шаблон CSV" : "Download CSV template"}</Button>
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
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!csv.trim()} onClick={() => void action("preview")}>{ru ? "Проверить CSV" : "Validate CSV"}</Button>
        {preview && <Button variant="primary" size="sm" disabled={!!preview.errors.length || !preview.rows.length}
          onClick={() => void action("import")}>{ru ? "Добавить в списки" : "Import into lists"}</Button>}
      </div>
    </fieldset>
    {error && <div className="mt-3"><Notice kind="error" live>{error}</Notice></div>}
    {status && <p role="status" className="mt-3 text-sm text-brand">{status}</p>}
    {preview && <div className="mt-3 rounded-md border border-rule p-3 text-sm">
      <p>{ru ? "Готово" : "Ready"} · {preview.rows.length} / {ru ? "дубли" : "duplicates"} · {preview.duplicates} / {ru ? "ошибки" : "errors"} · {preview.errors.length}</p>
      {preview.errors.slice(0, 10).map(item => <p className="mt-1 text-warn-text" key={item.row}>{ru ? "Строка" : "Row"} {item.row} · {item.message}</p>)}
      {preview.rows.slice(0, 10).map(item => <p className="mt-1 break-all" key={item.address}>{personalCategoryLabel[item.category][lang]} · {item.label} · {item.address}</p>)}
    </div>}
  </details>;
}
