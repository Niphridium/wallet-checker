"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { activeDeepCheck, collectionAmount, requestDeepChecks, type CollectedTransfer, type StoppedCheck, type DeepCheckJob, type DeepCheckRun } from "@/lib/cases/deep-check-jobs";
import { CASE_LIMITS, type CaseDocument } from "@/lib/cases/model";
import { fmtDateTime, type Lang } from "@/lib/i18n";
import { transactionUrl } from "@/lib/risk/evidence";
import { flagText, reportPresentation, riskEvidenceItems } from "@/lib/i18n/report";
import { CaseReceiptBatch } from "./CaseReceiptBatch";
import type { ReceiptReview } from "@/lib/cases/receipt-review";
import type { RiskReport } from "@/lib/risk/types";

type Props = {
  lang: Lang;
  document: CaseDocument;
  endpoint?: string;
  caseHref?: string;
  historyEndpoint?: string;
  receiptEndpoint?: string;
  version: number;
  token: string;
  disabled: boolean;
  dirty: boolean;
  setBusy: (busy: boolean) => void;
  refresh: () => Promise<void>;
  errorText: (error: unknown, ru: boolean) => string;
};

const steps = {
  queued: ["В очереди", "Queued"],
  collect: ["Собираем расширенную историю и сверяем источники", "Collecting extended history and checking sources"],
  analyze: ["Оцениваем риски и связываем факторы с доказательствами", "Assessing risks and linking evidence"],
  save: ["Сохраняем результат в кейсе", "Saving the result to the case"],
  saved: ["Результат сохранён", "Result saved"],
  stopped: ["Остановлено владельцем", "Stopped by owner"],
  failed: ["Проверка не завершилась", "Check did not finish"],
};

export function CaseDeepChecks({ lang, document, endpoint, caseHref, historyEndpoint, receiptEndpoint, version, token, disabled, dirty, setBusy, refresh, errorText }: Props) {
  const ru = lang === "ru";
  const [address, setAddress] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const today = new Date().toISOString().slice(0, 10);
  const periodValid = (!from && !to) || Boolean(from && to && from <= to && to <= today);
  const [jobs, setJobs] = useState<DeepCheckJob[]>([]);
  const [resumed, setResumed] = useState<{ id: string; version: number | null }>();
  const [pollRevision, setPollRevision] = useState(0);
  const [error, setError] = useState("");
  const [pollFailed, setPollFailed] = useState(false);
  const pending = useRef<DeepCheckRun | null>(null);
  const refreshAttempt = useRef(0);
  const selected = document.addresses.some(entry => entry.address === address) ? address : document.addresses[0]?.address;
  const checks = document.deepChecks ?? [];
  const full = checks.length >= CASE_LIMITS.deepChecks;
  const inProgress = jobs.some(job => job.address === selected && activeDeepCheck(job));
  const newer = jobs.reduce((latest, job) => Math.max(latest, job.version ?? 0), version);

  useEffect(() => {
    if (!endpoint) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load(path: string) {
      let delay = 30_000;
      try {
        const result = await requestDeepChecks(path, token, undefined, controller.signal);
        if (controller.signal.aborted) return;
        setJobs(result);
        setPollFailed(false);
        if (result.some(activeDeepCheck)) delay = 4_000;
      } catch {
        if (controller.signal.aborted) return;
        setPollFailed(true);
      }
      timer = setTimeout(() => void load(path), delay);
    }
    void load(endpoint);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [endpoint, token, pollRevision]);

  async function refreshCase() {
    refreshAttempt.current = newer;
    setBusy(true);
    setError("");
    try { await refresh(); }
    catch (failure) { setError(errorText(failure, ru)); }
    finally { setBusy(false); }
  }
  const refreshCompleted = useEffectEvent(() => void refreshCase());
  useEffect(() => {
    if (endpoint && !dirty && !disabled && newer > version && newer > refreshAttempt.current) refreshCompleted();
  }, [endpoint, dirty, disabled, newer, version]);

  async function stop(job: DeepCheckJob) {
    if (!endpoint || disabled) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint + "/" + job.id, { method: "PATCH", headers: { Authorization: "Bearer " + token } });
      if (!response.ok) {
        const result = await response.json();
        if (result.error !== "already_finished") throw new Error(result.error);
      }
    } catch (failure) { setError(errorText(failure, ru)); }
    finally { setBusy(false); setPollRevision(value => value + 1); }
  }

  async function resume(sourceId: string) {
    if (!endpoint || disabled || dirty) return;
    setResumed(undefined);
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint + "/" + sourceId + "/resume", {
        method: "POST", headers: { Authorization: "Bearer " + token },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setResumed(result);
      setPollRevision(value => value + 1);
    } catch (failure) { setError(errorText(failure, ru)); }
    finally { setBusy(false); }
  }

  async function attachReceipt(runId: string, selection: { txId: string } | { txIds: string[]; operationId: string }) {
    if (!receiptEndpoint || disabled || dirty) return;
    setBusy(true);
    try {
      const response = await fetch(receiptEndpoint, { method: "POST", cache: "no-store",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ baseVersion: version, runId, ...selection }) });
      if (!response.ok) throw new Error((await response.json()).error);
      await refresh();
    } finally { setBusy(false); }
  }

  const receiptProps = (runId: string): ReceiptActions => ({
    saved: (document.tronReceipts ?? []).filter(r => r.runId === runId),
    version, review: document.receiptReviews?.find(r => r.runId === runId),
    onAttach: receiptEndpoint ? txId => attachReceipt(runId, { txId }) : undefined,
    onBatch: receiptEndpoint ? (txIds, operationId) => attachReceipt(runId, { txIds, operationId }) : undefined,
    disabled: dirty || disabled, errorText,
  });

  async function run(retry?: DeepCheckJob) {
    const target = retry?.address ?? selected;
    if (!endpoint || !target || disabled || dirty || full || (!retry && !periodValid)) return;
    if (!document.addresses.some(entry => entry.address === target) || jobs.some(job => job.address === target && activeDeepCheck(job))) return;
    const period = retry ? retry.history_period ?? undefined : from && to ? { from, to } : undefined;
    if (pending.current?.address !== target || pending.current.period?.from !== period?.from || pending.current.period?.to !== period?.to) {
      pending.current = { address: target, runId: crypto.randomUUID(), period };
    }
    setBusy(true);
    setError("");
    try {
      const accepted = await requestDeepChecks(endpoint, token, [pending.current]);
      setJobs(existing => [...accepted, ...existing.filter(job => !accepted.some(entry => entry.id === job.id))]);
      setPollRevision(value => value + 1);
      pending.current = null;
    } catch (failure) {
      setError(errorText(failure, ru));
      setPollRevision(value => value + 1);
    } finally {
      setBusy(false);
    }
  }

  if (!document.addresses.length && !checks.length && !jobs.length && !document.stoppedChecks?.length) return null;
  return (
    <section id="deep-check" className="glass scroll-mt-6 space-y-4 rounded-xl p-5">
      <h3 className="text-lg font-semibold">{ru ? "Глубокая проверка" : "Deep check"}</h3>
      {endpoint && !!document.addresses.length && (
        <form className="space-y-3" onSubmit={event => { event.preventDefault(); void run(); }}>
          <label className="block text-sm">
            {ru ? "Адрес из кейса" : "Case address"}
            <select className="mt-2 block w-full rounded-lg border border-rule bg-paper px-3 py-2 font-mono" disabled={disabled} value={selected} onChange={event => setAddress(event.target.value)}>
              {document.addresses.map(entry => <option key={entry.address} value={entry.address}>{entry.chain === "bitcoin" ? "BTC" : "TRON"} · {entry.address}</option>)}
            </select>
          </label>
          <fieldset className="flex flex-wrap gap-3 text-sm" disabled={disabled}>
            <legend className="mb-1 font-medium">{ru ? "Период переводов (UTC)" : "Transfer period (UTC)"}</legend>
            <label>{ru ? "С даты" : "From date"}
              <input type="date" className="ml-2 rounded border border-rule bg-paper p-2" max={to || today}
                required={Boolean(to)} value={from} onChange={event => setFrom(event.target.value)} />
            </label>
            <label>{ru ? "По дату" : "Through date"}
              <input type="date" className="ml-2 rounded border border-rule bg-paper p-2" min={from} max={today}
                required={Boolean(from)} value={to} onChange={event => setTo(event.target.value)} />
            </label>
          </fieldset>
          <p className="text-sm text-ink-soft">{!from && !to
            ? (ru ? "Без дат проверяются последние подтверждённые переводы." : "Leave both dates empty to check the latest confirmed transfers.")
            : !periodValid ? (ru ? "Укажите обе даты по порядку, до сегодняшнего дня включительно." : "Enter both dates in order, ending today or earlier.")
            : (ru ? "Обе даты включены. Баланс и санкционные списки проверяются на момент запуска." : "Both dates are included. Balance and sanctions lists are checked at run time.")}</p>
          <p className="text-sm text-ink-soft">
            {document.addresses.find(entry => entry.address === selected)?.chain === "bitcoin"
              ? (ru ? "Период применяется к 100 последним подтверждённым транзакциям BTC. Более ранние переводы могут остаться за пределами выборки." : "The date filter covers the latest 100 confirmed BTC transactions. Older transfers may fall outside this sample.")
              : (ru ? "До 800 подтверждённых переводов USDT в сети TRON за выбранный период." : "Up to 800 confirmed USDT transfers on TRON for the selected period.")}
          </p>
          <button className="rounded-lg border border-rule px-4 py-2 text-sm hover:border-brand disabled:opacity-50" disabled={disabled || dirty || full || inProgress || !periodValid}>
            {ru ? "Запустить глубокую проверку" : "Run deep check"}
          </button>
          {dirty && <p className="text-sm text-ink-soft">{ru ? "Сначала сохраните правки кейса." : "Save your case edits first."}</p>}
          {full && <p className="text-sm text-ink-soft">{ru ? "В кейсе сохранено 20 глубоких проверок. Для следующей создайте новый кейс." : "This case holds 20 deep checks. Create another case for a new check."}</p>}
        </form>
      )}
      {endpoint && <div aria-live="polite">
        {resumed && !jobs.some(job => job.id === resumed.id) && <p className="text-sm">
          {resumed.version && caseHref ? <a className="text-brand underline" href={`${caseHref}?version=${resumed.version}#deep-check-${resumed.id}`}>
            {ru ? `Открыть версию ${resumed.version}` : `Open version ${resumed.version}`}
          </a> : (ru ? "Продолжение поставлено в очередь." : "Continuation queued.")}
        </p>}
        {jobs.length > 0 && <ul className="divide-y divide-rule text-sm">
          {[...jobs.filter(activeDeepCheck), ...jobs.filter(job => !activeDeepCheck(job))].slice(0, 6).map(job => <li key={job.id} className="space-y-1 py-2">
            <p className="break-all font-mono">{job.chain === "bitcoin" ? "BTC" : "TRON"} · {job.address}</p>
            <p>{job.state === "saved" && job.partial ? (ru ? "Частичный результат сохранён" : "Partial result saved") : steps[job.state][ru ? 0 : 1]}</p>
            {job.resume_of && <p className="text-ink-soft">{ru ? "Продолжение остановленной проверки" : "Continuation of a stopped check"}</p>}
            {job.history_period && <p>{job.history_period.from} — {job.history_period.to} UTC</p>}
            {activeDeepCheck(job) && job.checkpoint_count !== undefined && <p className="text-ink-soft">
              {ru ? "Сохранено записей" : "Records collected"} · {job.checkpoint_count}
            </p>}
            {activeDeepCheck(job) && <button type="button" disabled={disabled} onClick={() => void stop(job)} className="rounded-lg border border-rule px-3 py-1 hover:border-brand disabled:opacity-50">
              {ru ? "Остановить сбор" : "Stop collection"}
            </button>}
            {job.error_code && <p className="text-warn">{errorText(new Error(job.error_code), ru)}</p>}
            {job.state === "failed" && !job.resume_of && document.addresses.some(entry => entry.address === job.address) &&
              <RetryCheck job={job} ru={ru} disabled={disabled || dirty || full || jobs.some(other => other.address === job.address && activeDeepCheck(other))} run={() => void run(job)} />}
            {job.version && caseHref && <a className="text-brand underline" target={dirty ? "_blank" : undefined} rel={dirty ? "noreferrer" : undefined}
              href={`${caseHref}?version=${job.version}#deep-check-${job.id}`}>
              {ru ? `Открыть версию ${job.version}` : `Open version ${job.version}`}
            </a>}
          </li>)}
        </ul>}
        {jobs.some(activeDeepCheck) && <p className="mt-2 text-sm text-ink-soft">{ru ? "Можно закрыть вкладку. Результат появится в кейсе." : "You can close this tab. The result will appear in the case."}</p>}
        {newer > version && !dirty && !disabled && <button type="button" className="mt-2 text-sm text-brand underline" onClick={() => void refreshCase()}>
          {ru ? "Обновить кейс" : "Refresh case"}
        </button>}
        {pollFailed && <p className="mt-2 text-sm text-warn">{ru ? "Статус временно недоступен. Обновим автоматически." : "Status is temporarily unavailable. It will refresh automatically."}</p>}
        {error && <p className="mt-2 text-sm text-warn">{error}</p>}
      </div>}
      {historyEndpoint && document.stoppedChecks?.slice().reverse().map(check =>
        <StoppedResult key={check.id} receipt={receiptProps(check.id)} check={check} endpoint={historyEndpoint + "/" + check.id} token={token} lang={lang}
          onResume={endpoint && !jobs.some(job => job.resume_of === check.id && job.state !== "failed") ? () => void resume(check.id) : undefined}
          disabled={disabled || dirty || jobs.some(job => job.address === check.address && activeDeepCheck(job))} />)}
      {checks.length > 0 && <div className="divide-y divide-rule">
        {checks.slice().reverse().map(report => <DeepCheckResult key={report.id} receipt={receiptProps(report.id)} report={report} lang={lang} />)}
      </div>}
    </section>
  );
}

function RetryCheck({ job, ru, disabled, run }: { job: DeepCheckJob; ru: boolean; disabled: boolean; run: () => void }) {
  const until = job.error_code === "history_rate_limit" ? Date.parse(job.updated_at) + 10_000 : 0;
  const [ready, setReady] = useState(() => !(Date.now() < until));
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);
  return <button type="button" disabled={disabled || !ready} onClick={run} className="text-brand underline disabled:opacity-50">
    {ready ? (ru ? "Повторить за тот же период" : "Retry the same period") : (ru ? "Пауза до 10 секунд" : "Waiting up to 10 seconds")}
  </button>;
}

function StoppedResult({ check, endpoint, token, lang, onResume, disabled, receipt }: { receipt: ReceiptActions; check: StoppedCheck; endpoint: string; token: string; lang: Lang; onResume?: () => void; disabled: boolean }) {
  const ru = lang === "ru";
  const [rows, setRows] = useState<CollectedTransfer[]>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [limit, setLimit] = useState(25);
  async function load() {
    if (loading || rows) return;
    setLoading(true);
    setFailed(false);
    try {
      const response = await fetch(endpoint, { cache: "no-store", headers: { Authorization: "Bearer " + token } });
      if (!response.ok) throw new Error();
      setRows((await response.json()).rows);
    } catch { setFailed(true); }
    finally { setLoading(false); }
  }
  const asset = check.chain === "tron" ? "USDT" : "BTC";
  return <section id={`deep-check-${check.id}`} className="space-y-2 border-t border-rule py-3 text-sm">
    <p className="break-all font-medium">{check.chain === "tron" ? "TRON" : "BTC"} · {check.address}</p>
    {check.historyPeriod && <p>{ru ? "Период переводов" : "Transfer period"} · {check.historyPeriod.from} — {check.historyPeriod.to} UTC</p>}
    <p>{ru ? "Сбор остановлен" : "Collection stopped"} · {fmtDateTime(check.stoppedAt, lang)} UTC</p>
    <p>{ru ? `Сохранено записей: ${check.count}. Итоговая оценка риска отсутствует.` : `Saved records: ${check.count}. No risk assessment was completed.`}</p>
    {onResume && <div><button type="button" onClick={onResume} disabled={disabled} className="rounded-lg border border-rule px-3 py-1 hover:border-brand disabled:opacity-50">
      {ru ? "Продолжить сбор" : "Resume collection"}
    </button></div>}
    {check.count > 0 && !rows && <button type="button" className="text-brand underline" disabled={loading} onClick={() => void load()}>
      {loading ? (ru ? "Загрузка…" : "Loading…") : (ru ? "Открыть полученную историю" : "Open collected history")}
    </button>}
    {failed && <p role="alert">{ru ? "Не удалось открыть записи. Попробуйте ещё раз." : "Could not load records. Please try again."}</p>}
    {rows && check.chain === "tron" && <ReceiptControl actions={receipt} ids={rows.map(r => r.txId)} lang={lang} />}
    {rows && <><ul className="divide-y divide-rule">{rows.slice(0, limit).map((row, index) => {
      const amount = collectionAmount(row.amountUnits, check.chain);
      return <li key={index} className="break-all py-2">
        <a className="text-brand underline" href={transactionUrl({ asset, txId: row.txId })} target="_blank" rel="noreferrer">{row.txId}</a>
        <div>{row.direction === "incoming" ? (ru ? "Входящий" : "Incoming") : row.direction === "outgoing" ? (ru ? "Исходящий" : "Outgoing") : (ru ? "Себе" : "Self")} · {amount} {asset}{asset === "BTC" && (ru ? " (изменение по адресу)" : " (net address flow)")}{row.timestamp && " · " + fmtDateTime(new Date(row.timestamp).toISOString(), lang) + " UTC"}</div>
        {row.from && row.to && <div>{row.from} → {row.to}</div>}
      </li>;
    })}</ul>{rows.length > limit && <button type="button" className="text-brand underline" onClick={() => setLimit(limit + 25)}>{ru ? "Ещё 25" : "Show 25 more"}</button>}</>}
  </section>;
}

function DeepCheckResult({ report, lang, receipt }: { report: RiskReport; lang: Lang; receipt: ReceiptActions }) {
  const view = reportPresentation(report, lang);
  const id = `deep-check-${report.id}`;
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const openLinked = () => {
      if (window.location.hash === `#${id}` && details.current) {
        details.current.open = true;
        details.current.scrollIntoView({ block: "nearest" });
      }
    };
    openLinked();
    window.addEventListener("hashchange", openLinked);
    return () => window.removeEventListener("hashchange", openLinked);
  }, [id]);
  return <details id={id} ref={details} className="scroll-mt-24 py-3">
    <summary className="cursor-pointer text-sm">
      <span className="whitespace-nowrap">{view.network}</span>{" · "}
      <span className="break-all">{report.address}</span>{" · "}
      <span>{fmtDateTime(report.generatedAt, lang)} UTC</span>{" · "}
      <span className="whitespace-nowrap">{view.score === null ? "—" : `${view.score}/100`}</span>
    </summary>
    <div className="mt-2 space-y-2 text-sm">
      {report.historyPeriod && <p>{lang === "ru" ? "Период переводов" : "Transfer period"} · {report.historyPeriod.from} — {report.historyPeriod.to} UTC</p>}
      {report.continuedCollection && <p>
        {lang === "ru" ? "История переводов по" : "Transfer history through"} {fmtDateTime(report.continuedCollection.historyCutoff, lang)} UTC ·{" "}
        <a className="text-brand underline" href={`#deep-check-${report.continuedCollection.stoppedRunId}`}>{lang === "ru" ? "Открыть остановленную проверку" : "Open the stopped check"}</a>
      </p>}
      <p>{lang === "ru" ? "Результат сохранён" : "Result saved"}</p>
      {report.facts.historyStatus === "checked" && report.facts.transfersAnalyzed === 0 && <p>{lang === "ru" ? "Источник вернул пустую выборку переводов." : "The source returned an empty transfer sample."}</p>}
      <p>{view.partial ?? view.coverageStatus} {view.historyWindow}</p>
      <p className="break-all text-ink-soft">{view.methodology} · {report.id}</p>
      {report.flags.length > 0 && <ul className="list-disc space-y-2 pl-5">
        {report.flags.map(flag => {
          const text = flagText(flag, lang, report.chain);
          return <li key={flag.code}><strong>{text.title}</strong>
            {text.detail && <p>{text.detail}</p>}
            {riskEvidenceItems(flag, report, lang).slice(0, 5).map((item, index) => <p className="break-all" key={index}>
              {item.href ? <a className="text-brand underline" href={item.href} rel="noreferrer" target="_blank">{item.label}</a> : item.label}
            </p>)}
          </li>;
        })}
      </ul>}
      {report.chain === "tron" && <ReceiptControl actions={receipt} ids={(report.evidence ?? []).filter(tx => tx.asset === "USDT").map(tx => tx.txId)} lang={lang} />}
      {view.keyTransactions.length > 0 && <ul className="space-y-1">
        {view.keyTransactions.map(tx => <li key={tx.href}><a className="break-all text-brand underline" href={tx.href} rel="noreferrer" target="_blank">{tx.txId}</a></li>)}
      </ul>}
    </div>
  </details>;
}

type ReceiptActions = {
  saved: NonNullable<CaseDocument["tronReceipts"]>;
  version: number;
  review?: ReceiptReview;
  onBatch?: (txIds: string[], operationId: string) => Promise<void>;
  onAttach?: (txId: string) => Promise<void>;
  disabled: boolean;
  errorText: Props["errorText"];
};

function ReceiptControl({ ids, actions, lang }: { ids: string[]; actions: ReceiptActions; lang: Lang }) {
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const hashes = [...new Set(ids)];
  if (!hashes.length) return null;
  const txId = hashes.includes(selected) ? selected : hashes[0];
  const saved = actions.saved.find(r => r.txId === txId);
  const ru = lang === "ru";
  return <div className="space-y-2 rounded-xl border border-rule p-3">
    <label className="block">{ru ? "Подтверждение перевода USDT" : "USDT transfer receipt"}
      <select className="mt-1 block w-full min-w-0 rounded-lg border border-rule bg-surface p-2 font-mono text-xs" value={txId}
        onChange={e => { setSelected(e.target.value); setError(""); }}>
        {hashes.map(hash => <option key={hash} value={hash}>{hash}</option>)}
      </select>
    </label>
    {saved ? <p>{ru ? "Сверено с TronGrid. Блок" : "Matched to TronGrid. Block"} {saved.block} · {ru ? "События" : "Log indexes"} {saved.indexes.join(", ")}</p>
      : actions.onAttach ? <button type="button" className="text-brand underline disabled:opacity-50" disabled={actions.disabled}
        onClick={async () => {
          setError("");
          try { await actions.onAttach?.(txId); } catch (failure) { setError(actions.errorText(failure, ru)); }
        }}>{ru ? "Сверить с TronGrid и сохранить версию" : "Check with TronGrid and save version"}</button>
      : <p>{ru ? "В этой версии подтверждение не сохранено." : "This version has no saved receipt for this transaction."}</p>}
    {(hashes.length > 1 || actions.review) && <CaseReceiptBatch key={actions.version} hashes={hashes} lang={lang}
      saved={actions.saved.map(r => r.txId)} review={actions.review} submit={actions.onBatch} disabled={actions.disabled} errorText={actions.errorText} />}
    {error && <p role="alert" className="text-warn">{error}</p>}
  </div>;
}
