"use client";

import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BATCH_FILE_LIMIT, BATCH_ROW_LIMIT, rowsWithResults, type Batch, type BatchError, type BatchState, type BatchSummary } from "@/lib/batch/model";
import { smartListCsv } from "@/lib/analysis/smart-input";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { downloadBlob } from "@/lib/browser/download";
import { ownerFetch } from "@/lib/api/client";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Badge, RiskBadge, StatusBadge } from "@/components/ui/Badge";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState, SignInPrompt } from "@/components/ui/EmptyState";
import { Field, Input } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";
import { clearCheckList, handedCheckList } from "@/components/SmartCheckField";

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
    case "rate_limit": return ru ? "Дневной лимит проверок исчерпан. Продолжите пакет после 00:00\u00a0UTC." : "The daily check limit is used up. Continue the batch after 00:00\u00a0UTC.";
    default: return ru ? "Действие не выполнено. Попробуйте ещё раз." : "The action failed. Please try again.";
  }
}

function openBatchReport(id: string, lang: Lang) {
  return href(`/risk-reports?report=${id}`, lang);
}

function request(token: string, query = "", body?: { action: "start"; id: string; text: string } | { action: "step"; id: string }) {
  return ownerFetch(endpoint + query, token, { method: body ? "POST" : "GET", json: body });
}

export function BatchChecks({ url, publicKey, lang, id }: { url: string; publicKey: string; lang: Lang; id?: string }) {
  const session = useBrowserSession(url, publicKey);
  const ru = lang === "ru";
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    return <SignInPrompt lang={lang} next={batchPath(id)} what={ru ? "Несколько адресов" : "Several addresses"} />;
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
  const [handed, setHanded] = useState(handedCheckList);
  const id = useRef<string | undefined>(undefined);
  const taken = useRef(false);

  useEffect(() => {
    let active = true;
    void request(token).then(async response => {
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (active) setBatches(data.batches);
    }).catch(() => { if (active) setListError(true); });
    return () => { active = false; };
  }, [token]);

  async function prepare(text: string) {
    id.current ??= crypto.randomUUID();
    const response = await request(token, "", { action: "start", id: id.current, text });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? "unavailable");
    router.push(href(batchPath(data.batch.id), lang));
  }

  function failed(cause: unknown) {
    setError(cause instanceof Error ? cause.message : "unavailable");
    setBusy(false);
    setHanded(undefined);
    id.current = undefined;
  }

  // Several addresses typed into the check field arrive here once and become a batch right away.
  const prepareHanded = useEffectEvent((addresses: string[]) => {
    if (taken.current) return;
    taken.current = true;
    clearCheckList();
    prepare(smartListCsv(addresses)).catch(failed);
  });
  useEffect(() => {
    if (handed) prepareHanded(handed);
  }, [handed]);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!file || busy) return;
    if (file.size > BATCH_FILE_LIMIT) { setError("file_limit"); return; }
    setBusy(true);
    setError("");
    await prepare(await file.text()).catch(failed);
  }

  return <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
    <Panel title={ru ? "Файл CSV" : "CSV file"}>
      {handed ? <p role="status" className="type-body">{ru ? `Готовим пакет: адресов — ${handed.length}…` : `Preparing a batch of ${handed.length} addresses…`}</p>
        : <form className="space-y-4" onSubmit={create}>
          <Field label={ru ? "Файл" : "File"} hint={ru
            ? `До ${BATCH_ROW_LIMIT} строк. Обязательный столбец address, необязательный chain (TRON или BTC). Кодировка UTF-8. Несколько адресов можно и просто вставить в поле «Проверки».`
            : `Up to ${BATCH_ROW_LIMIT} rows. Required column: address. Optional column: chain (TRON or BTC). Use UTF-8. You can also paste several addresses into the Check field.`}>
            <Input className="w-full min-w-0 text-sm file:mr-3 file:rounded-full file:border-0 file:bg-surface-2 file:px-3 file:py-1 file:font-bold file:text-ink"
              type="file" accept=".csv,text/csv" disabled={busy} onChange={event => {
                setFile(event.target.files?.[0]); setError(""); id.current = undefined;
              }} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={!file} loading={busy} loadingLabel={ru ? "Готовим…" : "Preparing…"}>{ru ? "Подготовить пакет" : "Prepare batch"}</Button>
            <Button onClick={() => downloadBlob(new Blob(["\uFEFFaddress,chain\r\n"], { type: "text/csv;charset=utf-8" }), "nexus-batch-template.csv")}>
              {ru ? "Скачать шаблон" : "Download template"}
            </Button>
          </div>
        </form>}
      {error && <div className="mt-4"><Notice kind="error" live>{message(error, ru)}</Notice></div>}
    </Panel>
    <Panel title={ru ? "Последние пакеты" : "Recent batches"}>
      {listError ? <Notice kind="error">{ru ? "Не удалось загрузить пакеты." : "Could not load batches."}</Notice>
        : batches === undefined ? <p role="status" className="type-small text-ink-soft">{ru ? "Загрузка…" : "Loading…"}</p>
          : batches.length ? <ul className="-my-1 max-h-96 divide-y divide-rule overflow-auto">
            {batches.map(batch => <li key={batch.id}>
              <Link className="flex min-h-12 items-center justify-between gap-3 py-2 hover:text-accent" href={href(batchPath(batch.id), lang)}>
                <span className="type-meta">{fmtDateTime(batch.created_at, lang, true)} UTC</span>
                <span className="type-small text-ink-soft">{ru ? "Строк" : "Rows"} · {batch.row_count} ›</span>
              </Link>
            </li>)}
          </ul> : <p className="type-small text-ink-soft">{ru ? "Пакетов пока нет." : "No batches yet."}</p>}
    </Panel>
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
        // A refused row is the daily limit (until 00:00 UTC): the batch stops and keeps its finished rows.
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
      downloadBlob(await response.blob(), `nexus-batch-${id}.csv`);
    } catch { setError("unavailable"); }
    finally { setExporting(false); }
  }

  const done = batch ? Math.round(finishedCount / Math.max(batch.row_count, 1) * 100) : 0;
  return <div className="space-y-5">
    {error && <Notice kind="error" live>{message(error, ru)}</Notice>}
    {!batch ? !error && <p role="status">{ru ? "Открываем пакет…" : "Opening batch…"}</p> : <>
      <Panel>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="type-meta text-ink-soft">{ru ? "Пакет" : "Batch"} · {fmtDateTime(batch.created_at, lang, true)} UTC</p>
            <p role="status" className="type-h2 mt-1.5">{ru ? `Готово ${finishedCount} из ${batch.row_count}` : `${finishedCount} of ${batch.row_count} finished`}</p>
          </div>
          <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
            <Button className="max-sm:w-full" disabled={exporting} onClick={() => void exportRows()}>{ru ? "Скачать CSV" : "Download CSV"}</Button>
            {unfinished(batch) && (working
              ? <Button className="max-sm:w-full" disabled={pausing} onClick={() => {
                keepGoing.current = false; setPausing(true);
              }}>{pausing ? (ru ? "Останавливаем…" : "Pausing…") : (ru ? "Приостановить" : "Pause")}</Button>
              : <Button className="max-sm:w-full" variant="primary" onClick={() => void run()}>{started
                ? (ru ? "Продолжить проверку" : "Resume checks") : (ru ? "Начать проверку" : "Start checks")}</Button>)}
          </div>
        </div>
        <div aria-hidden className="mt-4 h-2 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-brand" style={{ width: `${done}%` }} /></div>
        {working && <p role="status" className="type-small mt-3 text-ink-soft">{notice || (ru ? "Проверяем по одному адресу. Оставьте вкладку открытой." : "Checking one address at a time. Keep this tab open.")}</p>}
      </Panel>
      {/* A white card on wider screens; on a phone the rows are cards themselves. */}
      <div className="sm:rounded-card sm:border sm:border-rule sm:bg-surface sm:p-6 sm:shadow-card">
        <DataTable caption={ru ? "Адреса пакета" : "Batch addresses"} rowKey={({ row }) => String(row.position)} rows={rows}
          empty={<EmptyState title={ru ? "В пакете нет строк" : "The batch has no rows"} text={ru ? "Подготовьте новый пакет из файла или поля «Проверки»." : "Prepare a new batch from a file or the Check field."} />} columns={[
            { key: "position", header: "№", mono: true, hideOnPhone: true, render: ({ row }) => row.position },
            { key: "address", header: ru ? "Адрес" : "Address", primary: true, render: ({ row }) => <span className="block min-w-0">
              <span className="font-mono text-xs break-all sm:text-sm">{row.address || "—"}</span>
              <span className="type-small block text-ink-soft">{row.chain === "bitcoin" ? "Bitcoin" : row.chain === "tron" ? "TRON" : "—"}
                {row.duplicate_of !== null && ` · ${ru ? "дубликат строки" : "duplicate of row"} ${row.duplicate_of}`}</span>
            </span> },
            { key: "state", header: ru ? "Статус" : "Status", render: ({ result }) => <span className="grid justify-items-start gap-1">
              <StateBadge state={result.state} lang={lang} />
              {result.error_code && <span className="type-small text-ink-soft">{rowErrors[result.error_code][lang]}</span>}
            </span> },
            { key: "risk", header: ru ? "Риск" : "Risk", render: ({ result }) => result.score !== null && result.level
              ? <span className="inline-flex items-center gap-2"><RiskBadge level={result.level} lang={lang} size="sm" /><span className="font-bold tabular-nums">{result.score}</span></span> : "—" },
            { key: "report", header: ru ? "Отчёт" : "Report", align: "right", render: ({ result }) => result.report_id
              ? <ButtonLink size="sm" variant="quiet" href={openBatchReport(result.report_id, lang)}>{ru ? "Открыть ›" : "Open ›"}</ButtonLink> : "—" },
          ]} />
      </div>
    </>}
  </div>;
}

/** Row state by shape and word: checked rows carry a tick, a row in work the half circle. */
function StateBadge({ state, lang }: { state: BatchState; lang: Lang }) {
  const label = statuses[state][lang];
  if (state === "complete") return <StatusBadge status="ok">{label}</StatusBadge>;
  if (state === "running") return <StatusBadge status="work">{label}</StatusBadge>;
  return <Badge tone={state === "failed" ? "danger" : state === "partial" || state === "invalid" ? "warn" : "neutral"}>{label}</Badge>;
}
