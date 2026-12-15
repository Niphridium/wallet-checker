"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BATCH_FILE_LIMIT, BATCH_ROW_LIMIT, rowsWithResults, type Batch, type BatchError, type BatchState, type BatchSummary } from "@/lib/batch/model";
import { fmtDateTime, getDict, href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";

const button = "inline-flex min-h-10 items-center rounded-lg border border-rule px-3 py-2 text-sm enabled:hover:border-brand disabled:opacity-50";
const primary = `${button} border-brand bg-brand font-semibold text-brand-ink`;
const endpoint = "/api/batch-checks";
const batchPath = (id?: string) => id ? `/analysis/batch?batch=${id}` : "/analysis/batch";

const statuses: Record<BatchState, Record<Lang, string>> = {
  pending: { ru: "В очереди", en: "Pending" },
  running: { ru: "Проверяем", en: "Checking" },
  complete: { ru: "Проверено", en: "Checked" },
  partial: { ru: "Неполный отчёт", en: "Incomplete report" },
  failed: { ru: "Проверка не удалась", en: "Check failed" },
  invalid: { ru: "Ошибка в строке", en: "Invalid row" },
  duplicate: { ru: "Дубликат", en: "Duplicate" },
};
const rowErrors: Record<BatchError, Record<Lang, string>> = {
  columns: { ru: "Число столбцов отличается от заголовка.", en: "The column count differs from the header." },
  address: { ru: "Неверный адрес TRON или BTC.", en: "Invalid TRON or BTC address." },
  chain: { ru: "Указанная сеть не соответствует адресу.", en: "The specified network does not match the address." },
  source: { ru: "Не удалось получить данные или подготовить отчёт.", en: "Could not retrieve data or prepare a report." },
};

function message(code: string, ru: boolean) {
  switch (code) {
    case "file_limit": return ru ? "Максимальный размер файла — 32 КБ." : "The file size limit is 32 KB.";
    case "row_limit": return ru ? `В одном файле можно проверить до ${BATCH_ROW_LIMIT} строк.` : `A file can contain up to ${BATCH_ROW_LIMIT} rows.`;
    case "csv_header": return ru ? "Добавьте столбец address и проверьте заголовки на дубликаты." : "Include an address column and check for duplicate headers.";
    case "csv_empty": return ru ? "Добавьте в CSV хотя бы один адрес под заголовком." : "Add at least one address below the header.";
    case "csv_format": return ru ? "Проверьте кавычки и формат CSV." : "Check the CSV format and quotes.";
    case "report_limit": return ru ? "Достигнут лимит сохранённых отчётов. Готовые результаты доступны для выгрузки." : "You have reached the saved report limit. Completed rows are available to download.";
    case "not_found": return ru ? "Этот пакет недоступен." : "This batch is unavailable.";
    case "rate_limit": return ru ? "Достигнут лимит проверок. Продолжим после паузы." : "Check limit reached. The batch will resume after a pause.";
    default: return ru ? "Действие не выполнено. Попробуйте ещё раз." : "The action failed. Please try again.";
  }
}

function openBatchReport(id: string, lang: Lang) {
  return href(`/risk-reports?report=${id}`, lang);
}

function request(token: string, query = "", body?: { action: "start"; id: string; text: string } | { action: "step"; id: string }) {
  return fetch(endpoint + query, {
    method: body ? "POST" : "GET", cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
    body: body && JSON.stringify(body),
  });
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BatchChecks({ url, publicKey, lang, id }: { url: string; publicKey: string; lang: Lang; id?: string }) {
  const session = useBrowserSession(url, publicKey);
  const ru = lang === "ru";
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    const next = new URLSearchParams({ next: href(batchPath(id), lang) });
    return <Link className={button} href={`${href("/account", lang)}?${next}`}>{ru ? "Войти через кабинет" : "Sign in through your account"}</Link>;
  }
  return id ? <BatchDetail key={`${session.user.id}:${id}`} id={id} lang={lang} token={session.access_token} />
    : <BatchList key={session.user.id} lang={lang} token={session.access_token} />;
}

function BatchList({ lang, token }: { lang: Lang; token: string }) {
  const router = useRouter();
  const ru = lang === "ru";
  const [file, setFile] = useState<File>();
  const [batches, setBatches] = useState<BatchSummary[]>();
  const [listError, setListError] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useRef<string | undefined>(undefined);

  useEffect(() => {
    let active = true;
    void request(token).then(async response => {
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (active) setBatches(data.batches);
    }).catch(() => { if (active) setListError(true); });
    return () => { active = false; };
  }, [token]);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!file || busy) return;
    if (file.size > BATCH_FILE_LIMIT) { setError("file_limit"); return; }
    setBusy(true);
    setError("");
    id.current ??= crypto.randomUUID();
    try {
      const response = await request(token, "", { action: "start", id: id.current, text: await file.text() });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "unavailable");
      router.push(href(batchPath(data.batch.id), lang));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "unavailable");
      setBusy(false);
    }
  }

  return <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
    <form className="glass space-y-4 rounded-xl p-5" onSubmit={create}>
      <p className="text-sm text-ink-soft">{ru
        ? `До ${BATCH_ROW_LIMIT} строк. Обязательный столбец address, необязательный chain (TRON или BTC). Кодировка UTF-8.`
        : `Up to ${BATCH_ROW_LIMIT} rows. Required column: address. Optional column: chain (TRON or BTC). Use UTF-8.`}</p>
      <label className="block text-sm font-medium">{ru ? "Файл CSV" : "CSV file"}
        <input className="mt-2 block w-full min-w-0 rounded-lg border border-rule p-2 text-sm file:mr-2 file:rounded file:border-0 file:bg-surface-2 file:px-2 file:py-1 file:text-ink"
          type="file" accept=".csv,text/csv" disabled={busy} onChange={event => {
            setFile(event.target.files?.[0]); setError(""); id.current = undefined;
          }} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button className={primary} disabled={busy || !file}>{busy ? (ru ? "Готовим…" : "Preparing…") : (ru ? "Подготовить пакет" : "Prepare batch")}</button>
        <button type="button" className={button} onClick={() => download(new Blob(["\uFEFFaddress,chain\r\n"], { type: "text/csv;charset=utf-8" }), "wallet-batch-template.csv")}>
          {ru ? "Скачать шаблон" : "Download template"}
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-warn">{message(error, ru)}</p>}
    </form>
    <section className="glass rounded-xl p-5">
      <h2 className="font-semibold">{ru ? "Последние пакеты" : "Recent batches"}</h2>
      {listError ? <p className="mt-2 text-sm text-warn">{ru ? "Не удалось загрузить пакеты." : "Could not load batches."}</p>
        : batches === undefined ? <p role="status" className="mt-2 text-sm text-ink-soft">{ru ? "Загрузка…" : "Loading…"}</p>
          : batches.length ? <ul className="mt-2 max-h-96 divide-y divide-rule overflow-auto">
            {batches.map(batch => <li key={batch.id} className="py-2">
              <Link className="text-sm text-brand underline" href={href(batchPath(batch.id), lang)}>
                {fmtDateTime(batch.created_at, lang, true)} UTC
              </Link>
              <p className="text-xs text-ink-soft">{ru ? "Строк" : "Rows"} · {batch.row_count}</p>
            </li>)}
          </ul> : <p className="mt-2 text-sm text-ink-soft">{ru ? "Пакетов пока нет." : "No batches yet."}</p>}
    </section>
  </div>;
}

function BatchDetail({ id, lang, token }: { id: string; lang: Lang; token: string }) {
  const ru = lang === "ru";
  const [batch, setBatch] = useState<Batch>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const keepGoing = useRef(false);
  const query = `?batch=${id}`;

  useEffect(() => {
    let active = true;
    void request(token, query).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "unavailable");
      if (active) setBatch(data.batch);
    }).catch(cause => {
      if (active) setError(cause instanceof Error ? cause.message : "unavailable");
    });
    return () => { active = false; keepGoing.current = false; };
  }, [token, query]);

  const unfinished = (value: Batch) => value.rows.some(row => row.state === "pending" || row.state === "running");
  const rows = batch ? rowsWithResults(batch.rows) : [];
  const finishedCount = rows.filter(({ result }) => result.state !== "pending" && result.state !== "running").length;
  const started = batch?.rows.some(row => ["running", "complete", "partial", "failed"].includes(row.state));

  async function run() {
    if (!batch || working) return;
    keepGoing.current = true;
    setError("");
    setNotice("");
    setPausing(false);
    setWorking(true);
    try {
      while (keepGoing.current) {
        const response = await request(token, "", { action: "step", id });
        const data = await response.json();
        if (response.status === 429 && data.error === "rate_limit") {
          setNotice(message("rate_limit", ru));
          const delay = Math.max(5, Math.min(60, Number(response.headers.get("Retry-After")) || 10));
          await new Promise(resolve => window.setTimeout(resolve, delay * 1000));
          continue;
        }
        if (!response.ok) throw new Error(data.error ?? "unavailable");
        if (data.state === "waiting") {
          setNotice(ru ? "Ждём завершения уже начатой проверки." : "Waiting for the current check to finish.");
          await new Promise(resolve => window.setTimeout(resolve, 5000));
          continue;
        }
        setNotice("");
        if (data.batch) setBatch(data.batch);
        if (data.state === "done" || (data.batch && !unfinished(data.batch))) break;
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "unavailable"); }
    finally { keepGoing.current = false; setWorking(false); setPausing(false); setNotice(""); }
  }

  async function exportRows() {
    setExporting(true);
    try {
      const response = await request(token, `${query}&format=csv&lang=${lang}`);
      if (!response.ok) throw new Error();
      download(await response.blob(), `wallet-batch-${id}.csv`);
    } catch { setError("unavailable"); }
    finally { setExporting(false); }
  }

  return <div className="space-y-4">
    <Link className="inline-block text-sm text-brand underline" href={href(batchPath(), lang)}>{ru ? "Все пакеты" : "All batches"}</Link>
    {error && <p role="alert" className="text-sm text-warn">{message(error, ru)}</p>}
    {!batch ? !error && <p role="status">{ru ? "Открываем пакет…" : "Opening batch…"}</p> : <>
      <section className="glass space-y-3 rounded-xl p-4">
        <p role="status" className="font-medium">{ru ? "Готово" : "Finished"} · {finishedCount}/{batch.row_count}</p>
        <div className="flex flex-wrap gap-2">
          {unfinished(batch) && (working
            ? <button type="button" className={button} disabled={pausing} onClick={() => {
              keepGoing.current = false; setPausing(true);
            }}>{pausing ? (ru ? "Останавливаем…" : "Pausing…") : (ru ? "Приостановить" : "Pause")}</button>
            : <button type="button" className={primary} onClick={() => void run()}>{started
              ? (ru ? "Продолжить проверку" : "Resume checks") : (ru ? "Начать проверку" : "Start checks")}</button>)}
          <button type="button" className={button} disabled={exporting} onClick={() => void exportRows()}>{ru ? "Скачать CSV" : "Download CSV"}</button>
        </div>
        {working && <p role="status" className="text-sm text-ink-soft">{notice || (ru ? "Проверяем по одному адресу. Оставьте вкладку открытой." : "Checking one address at a time. Keep this tab open.")}</p>}
      </section>
      <ul className="glass divide-y divide-rule rounded-xl">
        {rows.map(({ row, result }) => <li key={row.position} className="grid gap-2 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(11rem,0.6fr)_8rem] sm:items-start">
          <div className="min-w-0 text-sm">
            <span className="mr-2 text-ink-soft">{row.position} · {row.chain === "bitcoin" ? "BTC" : row.chain === "tron" ? "TRON" : "—"}</span>
            <span className="break-all font-mono">{row.address || "—"}</span>
            {row.duplicate_of !== null && <p className="mt-1 text-xs text-ink-soft">{ru ? "Дубликат строки" : "Duplicate of row"} {row.duplicate_of}</p>}
          </div>
          <div className="text-sm">
            <p className={["partial", "failed", "invalid"].includes(result.state) ? "text-warn" : "text-ink-soft"}>{statuses[result.state][lang]}</p>
            {result.error_code && <p className="mt-1 text-xs text-ink-soft">{rowErrors[result.error_code][lang]}</p>}
            {result.score !== null && result.level && <p className="mt-1 text-xs">{getDict(lang).level[result.level]} · {result.score}/100</p>}
          </div>
          {result.report_id && <Link className="text-sm text-brand underline sm:justify-self-end" href={openBatchReport(result.report_id, lang)}>
            {ru ? "Открыть отчёт" : "Open report"}
          </Link>}
        </li>)}
      </ul>
    </>}
  </div>;
}
