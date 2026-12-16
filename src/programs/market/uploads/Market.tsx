"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { Disclosure } from "@/components/ui/Disclosure";
import { EmptyState, SignInPrompt } from "@/components/ui/EmptyState";
import { Field, Input } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { ownerFetch, ownerJson } from "@/lib/api/client";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { BUNDLE_LIMITS } from "../contract";
import { marketError, minuteText, type BatchPage, type BatchRow, type ImportAnswer } from "../view";
import { BatchScreen } from "./BatchScreen";
import { ItemScreen } from "./ItemScreen";

/**
 * «Рынок» → «Загрузки» (05-app.md, «Рынок»): the list of uploaded files with one primary action, «Загрузить файл»; an upload
 * (`?batch=`) with its lines; one line (`?batch=&item=`). Every value from a file is a code, a number or a time, printed as text.
 */
export function Market({ lang, url, publicKey, batch, item }: { lang: Lang; url: string; publicKey: string; batch?: string; item?: number }) {
  const ru = lang === "ru";
  const session = useBrowserSession(url, publicKey);
  const title = ru ? "Загрузки" : "Uploads";
  if (session === undefined) return <><PageHeader title={title} /><p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p></>;
  if (!session) return <><PageHeader title={title} />
    <SignInPrompt lang={lang} what={title} next={batch ? `/market?batch=${batch}${item ? `&item=${item}` : ""}` : "/market"} /></>;
  const key = `${session.user.id}:${batch ?? ""}:${item ?? ""}`;
  if (batch && item) return <ItemScreen key={key} batch={batch} item={item} token={session.access_token} lang={lang} />;
  if (batch) return <BatchScreen key={key} batch={batch} token={session.access_token} lang={lang} />;
  return <Uploads key={key} token={session.access_token} lang={lang} />;
}

type Pages = { rows: BatchRow[]; next: string | null; state: "loading" | "ready" | "more" | "error"; error: string };
const failed = (reason: unknown) => reason instanceof Error ? reason.message : "unavailable";
const SUM = /^[0-9a-f]{64}$/;

/** The kind of data of a batch; synthetic data says so on every screen (03-market.md, C-32). */
export function DataBadge({ kind, lang }: { kind: BatchRow["dataKind"]; lang: Lang }) {
  return kind === "synthetic" ? <Badge tone="unknown">{lang === "ru" ? "Выдуманные данные" : "Invented data"}</Badge>
    : <Badge>{lang === "ru" ? "Публичные данные" : "Public data"}</Badge>;
}

/** What an import did, in words. */
function importText(answer: ImportAnswer, lang: Lang) {
  const ru = lang === "ru";
  if (answer.result === "exists") return ru
    ? `Этот файл уже загружен ${fmtDateTime(answer.receivedAt, lang)}\u00a0UTC: ничего не добавлено.`
    : `This file was uploaded ${fmtDateTime(answer.receivedAt, lang)}\u00a0UTC: nothing was added.`;
  return ru
    ? `Файл загружен: ситуаций ${answer.items}, новых сигналов ${answer.stored}, повторов ${answer.duplicate}. Задач во «Входящих» ${answer.tasks}, из них новых ${answer.opened}.`
    : `The file is uploaded: ${answer.items} situations, ${answer.stored} new signals, ${answer.duplicate} repeats. ${answer.tasks} tasks in the inbox, ${answer.opened} of them new.`;
}

function Uploads({ token, lang }: { token: string; lang: Lang }) {
  const ru = lang === "ru";
  const [pages, setPages] = useState<Pages>({ rows: [], next: null, state: "loading", error: "" });
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File>();
  const [sum, setSum] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<ImportAnswer>();
  const picker = useRef<HTMLInputElement>(null);
  const fileLine = useId();

  const page = useCallback((cursor?: string) => ownerJson<BatchPage>(`/api/market?${new URLSearchParams({ batches: "", ...(cursor && { cursor }) })}`, token), [token]);
  const load = useCallback(() => page().then(first => setPages({ rows: first.rows, next: first.next, state: "ready", error: "" }),
    reason => setPages(before => ({ ...before, state: "error", error: failed(reason) }))), [page]);
  useEffect(() => { void load(); }, [load]);
  function more() {
    const cursor = pages.next;
    if (!cursor || pages.state === "more") return;
    setPages(before => ({ ...before, state: "more" }));
    page(cursor).then(added => setPages(before => ({ rows: [...before.rows, ...added.rows], next: added.next, state: "ready", error: "" })),
      reason => setPages(before => ({ ...before, state: "error", error: failed(reason) })));
  }

  function close() {
    setOpen(false); setFile(undefined); setSum(""); setError("");
  }
  async function upload() {
    const digest = sum.trim().toLowerCase();
    if (!file) return setError(ru ? "Выберите файл." : "Choose a file.");
    if (file.size > BUNDLE_LIMITS.bytes) return setError(marketError("too_large", ru));
    if (!SUM.test(digest)) return setError(marketError("digest_format", ru));
    setBusy(true); setError("");
    try {
      const response = await ownerFetch("/api/market", token, {
        method: "POST", body: file, headers: { "Content-Type": "application/x-ndjson", "X-Bundle-Sha256": digest },
      });
      const answer = await response.json().catch(() => ({ error: "unavailable" }));
      if (!response.ok) return setError(marketError(answer.error ?? "unavailable", ru, typeof answer.line === "number" ? answer.line : undefined));
      setDone(answer as ImportAnswer);
      close();
      if (answer.result === "imported") window.dispatchEvent(new Event("tasks-changed"));
      void load();
    } catch {
      setError(marketError("unavailable", ru));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <PageHeader title={ru ? "Загрузки" : "Uploads"}
      purpose={ru ? "Файлы рынка, которые вы загрузили. Каждая ситуация файла становится сигналом во «Входящих»: одна задача на пару и день."
        : "The market files you uploaded. Every situation of a file becomes a signal in the inbox: one task per pair and day."}
      action={<Button variant="primary" icon={<Upload aria-hidden className="size-4" />} onClick={() => { setDone(undefined); setOpen(true); }}>
        {ru ? "Загрузить файл" : "Upload a file"}</Button>} />
    <div className="space-y-6">
      <div aria-live="polite">
        {done && <Notice kind="info" action={<ButtonLink size="sm" href={href(`/market?batch=${done.batch}`, lang)}>{ru ? "Открыть загрузку" : "Open the upload"}</ButtonLink>}>
          {importText(done, lang)}</Notice>}
      </div>
      <Disclosure tone="panel" summary={ru ? "Как получить файл и сумму" : "How to get the file and its sum"}>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>{ru ? "Файл делает скрипт выгрузки рядом с движком рынка. Пока движка нет, есть выдуманный файл в коде сайта: "
            : "The export script next to the market engine makes the file. Until there is an engine, the site's code has an invented file: "}
          <code className="font-mono" translate="no">data/market/invented.ndjson</code>.</li>
          <li>{ru ? "Сумму печатает скрипт выгрузки. Для выдуманного файла её считает команда в терминале: " : "The export script prints the sum. For the invented file a terminal command computes it: "}
            <code className="break-all font-mono" translate="no">shasum -a 256 data/market/invented.ndjson</code>.</li>
          <li>{ru ? "Загрузка просит свежий код из приложения: не старше 15 минут." : "An upload asks for a fresh app code: at most 15 minutes old."}</li>
          <li>{ru ? "Пределы: файл до 1 МиБ, до 45 ситуаций, 5 загрузок в сутки UTC. Тот же файл второй раз ничего не добавит."
            : "Limits: a file up to 1 MiB, up to 45 situations, 5 uploads a UTC day. The same file again adds nothing."}</li>
        </ol>
      </Disclosure>
      <section aria-labelledby="market-uploads" className="space-y-3">
        <h2 id="market-uploads" className="type-h3">{ru ? "Загруженные файлы" : "Uploaded files"}</h2>
        <div aria-live="polite">
          {pages.state === "loading" && <p className="text-sm text-ink-soft">{ru ? "Загружаем список…" : "Loading the list…"}</p>}
          {pages.state === "error" && <Notice kind="error" action={<Button size="sm" onClick={() => { setPages(before => ({ ...before, state: "loading" })); void load(); }}>
            {ru ? "Повторить" : "Retry"}</Button>}>{marketError(pages.error, ru)}</Notice>}
        </div>
        {pages.state !== "loading" && pages.state !== "error" && <DataTable caption={ru ? "Загруженные файлы рынка" : "Uploaded market files"} rows={pages.rows} rowKey={row => row.id}
          empty={<EmptyState title={ru ? "Загрузок пока нет" : "No uploads yet"} text={ru
            ? "Загрузите файл рынка: его ситуации придут во «Входящие», по задаче на пару и день."
            : "Upload a market file: its situations arrive in the inbox, one task per pair and day."} />}
          columns={[
            { key: "received", header: ru ? "Получен, UTC" : "Received, UTC", primary: true, render: row => fmtDateTime(row.receivedAt, lang) },
            { key: "venue", header: ru ? "Площадка" : "Venue", render: row => <span className="font-mono" translate="no">{row.venue}</span> },
            { key: "period", header: ru ? "Период, UTC" : "Period, UTC", render: row => `${minuteText(row.observedFrom)} – ${minuteText(row.observedUntil)}` },
            { key: "items", header: ru ? "Ситуаций" : "Situations", align: "right", render: row => ru ? `${row.items} из ${row.counts.situations}` : `${row.items} of ${row.counts.situations}` },
            { key: "data", header: ru ? "Данные" : "Data", render: row => <DataBadge kind={row.dataKind} lang={lang} /> },
            { key: "open", header: ru ? "Действие" : "Action", render: row => <ButtonLink size="sm" href={href(`/market?batch=${row.id}`, lang)}
              aria-label={`${ru ? "Открыть загрузку" : "Open the upload"} ${fmtDateTime(row.receivedAt, lang)}`}>{ru ? "Открыть" : "Open"}</ButtonLink> },
          ]} />}
        {pages.next && <Button size="sm" loading={pages.state === "more"} loadingLabel={ru ? "Загружаем…" : "Loading…"} onClick={more}>
          {ru ? "Показать ещё" : "Show more"}</Button>}
      </section>
    </div>
    <ConfirmDialog open={open} tone="primary" busy={busy} title={ru ? "Загрузить файл рынка" : "Upload a market file"}
      confirmLabel={ru ? "Загрузить" : "Upload"} cancelLabel={ru ? "Отмена" : "Cancel"} onCancel={close} onConfirm={() => void upload()}>
      <div className="space-y-4 text-ink">
        <p className="text-ink-soft">{ru ? "Файл market-bundle/1 и сумма, которую напечатал скрипт выгрузки. Сайт сверит сумму до того, как что-то сохранить."
          : "A market-bundle/1 file and the sum the export script printed. The site checks the sum before it saves anything."}</p>
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium">{ru ? "Файл" : "File"}</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" disabled={busy} aria-describedby={fileLine} onClick={() => picker.current?.click()}>
              {file ? (ru ? "Выбрать другой файл" : "Choose another file") : (ru ? "Выбрать файл" : "Choose a file")}</Button>
            <span id={fileLine} className="min-w-0 break-all text-sm text-ink-soft">
              {file ? `${file.name} · ${file.size.toLocaleString(ru ? "ru-RU" : "en-US")} ${ru ? "байт" : "bytes"}` : (ru ? "Файл не выбран" : "No file chosen")}</span>
          </div>
          <input ref={picker} type="file" accept=".ndjson,application/x-ndjson" className="sr-only" tabIndex={-1} aria-hidden
            onChange={event => { setFile(event.currentTarget.files?.[0]); setError(""); event.currentTarget.value = ""; }} />
        </div>
        <Field label={ru ? "Сумма SHA-256" : "SHA-256 sum"} hint={ru ? "64 знака из 0–9 и a–f." : "64 characters of 0–9 and a–f."}>
          <Input mono className="w-full" value={sum} disabled={busy} spellCheck={false} autoComplete="off" autoCapitalize="off" name="bundle-sha256"
            placeholder={ru ? "Вставьте сумму…" : "Paste the sum…"} onChange={event => { setSum(event.target.value); setError(""); }} />
        </Field>
        {error && <Notice kind="error" live>{error}</Notice>}
      </div>
    </ConfirmDialog>
  </>;
}
