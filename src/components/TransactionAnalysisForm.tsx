"use client";

import { GraphAddressCopy } from "./GraphAddressCommands";
import { GraphWalletMonitor } from "./GraphWalletMonitor";
import { WalletBlockAction } from "./WalletBlockAction";
import Link from "next/link";
import { BitcoinTransactionPattern } from "./BitcoinOutputReview";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ofacRecordUrl } from "@/lib/entities/model";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { transactionUrl } from "@/lib/risk/evidence";
import type { Chain } from "@/lib/risk/types";
import { useBrowserSession } from "@/lib/storage/use-session";
import { formatTransactionAmount, parseTransactionLookup, transactionHistoryPath, transactionSearchQuery, type LiveTransactionAnalysis, type TransactionAnalysis, type TransactionLookup, type TransactionSnapshot } from "@/lib/transactions/model";
import { transactionTransfers, transactionTransferQuery, transactionTransferSelector } from "@/lib/transactions/transfer-selection";

const field = "mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2.5 text-sm";
const panel = "glass min-w-0 rounded-xl p-4 sm:p-5";
const link = "text-brand underline underline-offset-2";

const copy = {
  ru: {
    network: "Сеть", hash: "Хеш транзакции", submit: "Найти транзакцию", loading: "Получаем данные блокчейна…",
    invalid_query: "Введите хеш из 64 шестнадцатеричных символов.", rate_limit: "Достигнут лимит запросов. Повторите через минуту.",
    not_found: "Транзакция пока не найдена в выбранной сети. Проверьте сеть и хеш.",
    provider_unavailable: "Источник данных временно недоступен. Повторите запрос позже.",
    confirmed: "Подтверждена", pending: "Ожидает подтверждения", failed: "Выполнена с ошибкой", unknown: "Исполнение не подтверждено",
    detail: "Данные транзакции", block: "Блок", date: "Дата в блокчейне", fee: "Комиссия", finder: "Найти в сохранённых отчётах", explorer: "Открыть в обозревателе",
    inputs: "Входы BTC", outputs: "Выходы BTC", coinbase: "Награда за блок", unknownInput: "Предыдущий выход недоступен",
    unknownAddress: "Выход без стандартного адреса", from: "Откуда", to: "Куда", transfers: "Переводы TRX и USDT",
    noTransfers: "В подтверждённых данных нет переводов TRX и USDT, которые показывает этот экран.",
    pendingTransfers: "Переводы появятся после подтверждения успешного исполнения.",
    failedTransfers: "Транзакция завершилась ошибкой. Успешных переводов нет.",
    bitcoinNote: "Входы и выходы показываются отдельно. В сложной транзакции блокчейн не связывает каждый вход с конкретным получателем.",
    ofac: "Совпадения с OFAC SDN", noMatches: "Прямых совпадений среди показанных адресов нет.",
    unavailableOfac: "Актуальность списка не подтверждена.", uncheckedOfac: "В данных пока нет адресов для сверки.",
    publishedAt: "Дата списка", source: "Источники", more: "Показать ещё",
    history: "История транзакций", findInHistory: "Найти этот хеш в истории", save: "Сохранить в историю", saved: "Сохранено", saving: "Сохраняем…",
    saveError: "Не удалось сохранить результат. Попробуйте ещё раз.", saveLimit: "В истории уже 1000 результатов.",
    saveExpired: "Время сохранения истекло. Повторите поиск, чтобы получить новый снимок.",
    signInToSave: "Для сохранения результатов войдите в кабинет в отдельной вкладке.",
    savedResult: "Сохранённый результат", signInForSaved: "Войдите, чтобы открыть сохранённый результат",
    savedMissing: "Сохранённый результат недоступен.", newSearch: "Найти другую транзакцию",
  },
  en: {
    network: "Network", hash: "Transaction hash", submit: "Find transaction", loading: "Loading blockchain data…",
    invalid_query: "Enter a 64-character hexadecimal hash.", rate_limit: "Request limit reached. Try again in a minute.",
    not_found: "The transaction could not be found on this network. Check the network and hash.",
    provider_unavailable: "The data provider is temporarily unavailable. Try again later.",
    confirmed: "Confirmed", pending: "Awaiting confirmation", failed: "Execution failed", unknown: "Execution not verified",
    detail: "Transaction details", block: "Block", date: "Block time", fee: "Fee", finder: "Find saved reports", explorer: "Open in explorer",
    inputs: "BTC inputs", outputs: "BTC outputs", coinbase: "Block reward (coinbase)", unknownInput: "Previous output unavailable",
    unknownAddress: "Output without a standard address", from: "From", to: "To", transfers: "TRX and USDT transfers",
    noTransfers: "The confirmed data contain no TRX or USDT transfers supported by this view.",
    pendingTransfers: "Transfers will appear after successful execution is confirmed.",
    failedTransfers: "The transaction failed. There were no successful transfers.",
    bitcoinNote: "Inputs and outputs are shown separately. A complex Bitcoin transaction does not map each input to a specific recipient.",
    ofac: "OFAC SDN matches", noMatches: "No exact matches among the displayed addresses.",
    unavailableOfac: "The freshness of the sanctions list could not be verified.", uncheckedOfac: "No addresses are available to screen yet.",
    publishedAt: "List publication date", source: "Sources", more: "Show more",
    history: "Transaction history", findInHistory: "Find this hash in history", save: "Save to history", saved: "Saved", saving: "Saving…",
    saveError: "Could not save the result. Try again.", saveLimit: "Your history already contains 1,000 results.",
    saveExpired: "This result has expired for saving. Run a new lookup to get a fresh snapshot.",
    signInToSave: "Sign in to your account in a separate tab to save results.",
    savedResult: "Saved result", signInForSaved: "Sign in to open the saved result",
    savedMissing: "Saved result is unavailable.", newSearch: "Find another transaction",
  },
};
type LookupError = "invalid_query" | "rate_limit" | "not_found" | "provider_unavailable";

export function TransactionAnalysisForm({ lang, url, publicKey, initial }: {
  lang: Lang; url?: string; publicKey?: string; initial?: TransactionLookup;
}) {
  const t = copy[lang];
  const session = useBrowserSession(url, publicKey);
  const [network, setNetwork] = useState<Chain>(initial?.chain ?? "tron");
  const [hash, setHash] = useState(initial?.hash ?? "");
  const [result, setResult] = useState<LiveTransactionAnalysis>();
  const [error, setError] = useState<LookupError>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const lookup = parseTransactionLookup(network, hash);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (running.current) return;
    setResult(undefined);
    setError(undefined);
    if (!lookup) { setError("invalid_query"); return; }
    running.current = true;
    setBusy(true);
    try {
      const reply = await fetch(`/api/transaction-analysis?${transactionSearchQuery(lookup.chain, lookup.hash)}`, { cache: "no-store" });
      if (reply.ok) setResult(await reply.json() as LiveTransactionAnalysis);
      else setError(reply.status === 404 ? "not_found" : reply.status === 429 ? "rate_limit" : "provider_unavailable");
    } catch {
      setError("provider_unavailable");
    } finally {
      setBusy(false);
      running.current = false;
    }
  }

  return <div className="space-y-4">
    <Link className={`${link} inline-block text-sm`} href={href(transactionHistoryPath(), lang)}>{t.history}</Link>
    <form className={panel} onSubmit={event => void submit(event)}>
      <fieldset disabled={busy} className="grid min-w-0 items-end gap-3 sm:grid-cols-[8rem_minmax(0,1fr)_auto]">
        <label className="text-sm">{t.network}<select className={field} value={network} onChange={event => setNetwork(event.target.value === "bitcoin" ? "bitcoin" : "tron")}>
          <option value="tron">TRON</option><option value="bitcoin">BTC</option>
        </select></label>
        <label className="min-w-0 text-sm">{t.hash}<input className={`${field} font-mono`} value={hash} onChange={event => setHash(event.target.value)} required maxLength={80} spellCheck={false} autoComplete="off" /></label>
        <button className="rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-brand-ink disabled:opacity-50">{t.submit}</button>
      </fieldset>
      {lookup && url && publicKey && <Link className={`${link} mt-3 inline-block text-sm`} prefetch={false}
        href={href(transactionHistoryPath(lookup), lang)}>{t.findInHistory}</Link>}
    </form>
    {busy && <p role="status" className="text-sm text-ink-soft">{t.loading}</p>}
    {error && <p role="alert" className="text-sm text-warn">{t[error]}</p>}
    {result && <TransactionResult token={session?.access_token} key={`${result.transaction.chain}:${result.transaction.txId}`} result={result} lang={lang} action={
      result.saveKey && session ? <SaveAnalysis key={`${session.user.id}:${result.saveKey.id}`} analysis={result} token={session.access_token} lang={lang} />
        : result.saveKey && session === null ? <a className={link} href={href("/account", lang)} target="_blank" rel="noreferrer">{t.signInToSave}</a> : undefined
    } />}
  </div>;
}

function SaveAnalysis({ analysis, token, lang }: { analysis: LiveTransactionAnalysis; token: string; lang: Lang }) {
  const t = copy[lang];
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string>();
  const [error, setError] = useState("");
  const running = useRef(false);

  async function save() {
    const { saveKey, ...result } = analysis;
    if (!saveKey || running.current || saved) return;
    running.current = true;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/transaction-analysis/saved", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ...saveKey, result }),
      });
      if (!response.ok) {
        setError(response.status === 409 ? t.saveLimit : response.status === 400 ? t.saveExpired : t.saveError);
        return;
      }
      const { id } = await response.json();
      setSaved(id);
    } catch {
      setError(t.saveError);
    } finally {
      setSaving(false);
      running.current = false;
    }
  }
  if (saved) return <Link className={link} href={href(`/analysis/transaction?saved=${saved}`, lang)}>{t.saved}</Link>;
  return <div>
    <button className={`${link} disabled:opacity-50`} type="button" disabled={saving} onClick={() => void save()}>{saving ? t.saving : t.save}</button>
    {error && <p role="alert" className="mt-1 text-warn">{error}</p>}
  </div>;
}

export function SavedTransactionAnalysis({ id, lang, url, publicKey }: { id: string; lang: Lang; url: string; publicKey: string }) {
  const session = useBrowserSession(url, publicKey);
  const t = copy[lang];
  if (session === undefined) return <p role="status">{lang === "ru" ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    const next = href(`/analysis/transaction?saved=${id}`, lang);
    return <Link className={link} href={`${href("/account", lang)}?${new URLSearchParams({ next })}`}>{t.signInForSaved}</Link>;
  }
  return <ReadTransactionSnapshot key={`${session.user.id}:${id}`} id={id} token={session.access_token} lang={lang} />;
}

function ReadTransactionSnapshot({ id, token, lang }: { id: string; token: string; lang: Lang }) {
  const [snapshot, setSnapshot] = useState<TransactionSnapshot | null>();
  const t = copy[lang];
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/transaction-analysis/saved?id=${id}`, {
      headers: { Authorization: `Bearer ${token}` }, signal: controller.signal, cache: "no-store",
    }).then(async response => {
      if (!response.ok) throw new Error("Saved result unavailable");
      const data: { snapshot: TransactionSnapshot } = await response.json();
      if (!controller.signal.aborted) setSnapshot(data.snapshot);
    }).catch(() => { if (!controller.signal.aborted) setSnapshot(null); });
    return () => controller.abort();
  }, [id, token]);
  return <div className="space-y-4">
    <nav className="flex flex-wrap gap-4 text-sm">
      <Link className={link} href={href(transactionHistoryPath(), lang)}>{t.history}</Link>
      <Link className={link} href={href("/analysis/transaction", lang)}>{t.newSearch}</Link>
    </nav>
    {snapshot === undefined ? <p role="status">{lang === "ru" ? "Открываем сохранённый результат…" : "Opening saved result…"}</p>
      : snapshot === null ? <p role="alert" className="text-warn">{t.savedMissing}</p>
        : <>
          <p className="text-sm text-ink-soft">{t.savedResult} · {fmtDateTime(snapshot.observedAt, lang)} UTC</p>
          <TransactionResult token={token} result={snapshot.result} lang={lang} />
          <SavedTransactionApi snapshot={snapshot} lang={lang} />
        </>}
  </div>;
}

function SavedTransactionApi({ snapshot, lang }: { snapshot: TransactionSnapshot; lang: Lang }) {
  const ru = lang === "ru";
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const transfers = transactionTransfers(snapshot.result.transaction);
  const apiPath = `/api/v1/transactions/${snapshot.id}${query ? `?${query}` : ""}`;
  return <section className={`${panel} space-y-3`} aria-labelledby="transaction-api">
    <h2 id="transaction-api" className="text-lg font-semibold">{ru ? "Доступ через API" : "API access"}</h2>
    <p className="break-all text-sm text-ink-soft">{ru ? "ID снимка" : "Snapshot ID"} · <code>{snapshot.id}</code></p>
    {transfers.length > 0 && <label className="block text-sm">
      {ru ? "Перевод для запроса" : "Transfer to retrieve"}
      <select className={`${field} max-w-full`} value={query} onChange={event => { setQuery(event.target.value); setMessage(""); }}>
        <option value="">{ru ? "Вся транзакция" : "Entire transaction"}</option>
        {transfers.map(transfer => {
          const selector = transactionTransferSelector(transfer);
          const value = transactionTransferQuery(selector);
          const labels = ru
            ? { outputIndex: "Выход", eventIndex: "Событие", contractIndex: "Контракт", transferIndex: "Строка снимка" }
            : { outputIndex: "Output", eventIndex: "Event", contractIndex: "Contract", transferIndex: "Snapshot row" };
          return <option key={value} value={value}>
            {labels[selector.field]} {selector.index} · {formatTransactionAmount(transfer.units, transfer.asset, lang)}
            {transfer.to && ` · …${transfer.to.slice(-8)}`}
          </option>;
        })}
      </select>
    </label>}
    <label className="block text-sm">{ru ? "Путь запроса" : "API path"}
      <input className={`${field} font-mono`} value={apiPath} readOnly onFocus={event => event.target.select()} />
    </label>
    <div className="flex flex-wrap gap-4 text-sm">
      <button type="button" className={link} onClick={() => void navigator.clipboard.writeText(apiPath).then(
        () => setMessage(ru ? "Путь скопирован." : "Path copied."),
        () => setMessage(ru ? "Выделите и скопируйте путь из поля." : "Select and copy the path from the field."),
      )}>{ru ? "Скопировать путь" : "Copy path"}</button>
      <Link className={link} href={href("/integrations", lang)}>{ru ? "Ключи API" : "API keys"}</Link>
    </div>
    {message && <p role="status" className="text-sm">{message}</p>}
  </section>;
}

function TransactionResult({ result, lang, action, token }: { token?: string; result: TransactionAnalysis; lang: Lang; action?: ReactNode }) {
  const { transaction: tx, screening } = result;
  const t = copy[lang];
  const btc = tx.chain === "bitcoin";
  const hasAddresses = btc ? tx.inputs.some(item => item.kind === "previous_output" && item.address)
    || tx.outputs.some(item => item.address) : tx.transfers.length > 0;
  const details = [
    ...(tx.block !== undefined ? [[t.block, tx.block.toLocaleString(lang)]] : []),
    ...(tx.timestamp !== undefined ? [[t.date, `${fmtDateTime(new Date(tx.timestamp).toISOString(), lang)} UTC`]] : []),
    ...(tx.feeUnits !== undefined ? [[t.fee, formatTransactionAmount(tx.feeUnits, btc ? "BTC" : "TRX", lang)]] : []),
  ];
  const statusColor = tx.status === "confirmed" ? "bg-brand-tint text-brand" : "border border-rule text-warn";
  return <div className="space-y-4">
    <section className={panel} aria-labelledby="transaction-details">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold" id="transaction-details">{t.detail}</h2>
        <span className={`rounded-md px-2 py-1 text-xs font-semibold ${statusColor}`}>{t[tx.status]}</span>
      </div>
      <p className="mt-2 break-all font-mono text-sm text-ink-soft">{btc ? "BTC" : "TRON"} · {tx.txId}</p>
      {!!details.length && <dl className="mt-4 grid gap-3 border-t border-rule pt-4 sm:grid-cols-3">
        {details.map(([label, value]) => <div key={label}><dt className="text-xs text-ink-soft">{label}</dt><dd className="text-sm">{value}</dd></div>)}
      </dl>}
      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
        <a className={link} href={transactionUrl({ txId: tx.txId, asset: btc ? "BTC" : "USDT" })} target="_blank" rel="noreferrer">{t.explorer}</a>
        <Link className={link} href={href(`/risk-reports?${transactionSearchQuery(tx.chain, tx.txId)}`, lang)}>{t.finder}</Link>
        {action}
      </div>
    </section>
    {tx.chain === "bitcoin" ? <div className="grid gap-4 sm:grid-cols-2">
      <BitcoinTransactionPattern tx={tx} lang={lang} />
      <p className="text-sm text-ink-soft sm:col-span-2">{t.bitcoinNote}</p>
      <TransactionRows title={t.inputs} more={t.more} rows={tx.inputs} render={item => item.kind === "previous_output"
        ? <AddressAmount lang={lang} token={token} address={item.address} amount={formatTransactionAmount(item.units, "BTC", lang)} />
        : <p>{item.kind === "coinbase" ? t.coinbase : t.unknownInput}</p>} />
      <TransactionRows title={t.outputs} more={t.more} rows={tx.outputs} render={item =>
        <AddressAmount lang={lang} token={token} address={item.address} amount={formatTransactionAmount(item.units, "BTC", lang)} />} />
    </div> : <TransactionRows title={t.transfers} more={t.more} empty={tx.status === "confirmed" ? t.noTransfers : tx.status === "failed" ? t.failedTransfers : t.pendingTransfers}
      rows={tx.transfers} render={transfer => <div>
        <p className="mb-2 font-semibold">{formatTransactionAmount(transfer.units, transfer.asset, lang)}</p>
        <dl className="grid gap-2 sm:grid-cols-2">
          <div><dt className="text-xs text-ink-soft">{t.from}</dt><dd><TransactionAddress address={transfer.from} lang={lang} token={token} /></dd></div>
          <div><dt className="text-xs text-ink-soft">{t.to}</dt><dd><TransactionAddress address={transfer.to} lang={lang} token={token} /></dd></div>
        </dl>
      </div>} />}
    <section className={panel}>
      <h2 className="text-lg font-semibold">{t.ofac}</h2>
      {screening.publishDate && <p className="mt-2 text-xs text-ink-soft">{t.publishedAt} · {screening.publishDate}</p>}
      {!hasAddresses && <p className="mt-2 text-sm text-ink-soft">{t.uncheckedOfac}</p>}
      {hasAddresses && !screening.available && <p className="mt-2 text-sm text-warn">{t.unavailableOfac}</p>}
      {hasAddresses && screening.available && !screening.matches.length && <p className="mt-2 text-sm text-ink-soft">{t.noMatches}</p>}
      {!!screening.matches.length && <ul className="mt-2 divide-y divide-rule">
        {screening.matches.map(match => {
          const recordUrl = ofacRecordUrl(match.uid);
          return <li key={match.address} className="py-2 text-sm">
            {recordUrl ? <a className={link} href={recordUrl} target="_blank" rel="noreferrer">{match.name}</a> : match.name}
            <p className="break-all font-mono text-xs">{match.address}</p>
          </li>;
        })}
      </ul>}
    </section>
    <p className="text-xs text-ink-soft">{t.source} · {btc ? "Esplora API" : "TronGrid"} · OFAC SDN</p>
  </div>;
}

type AddressProps = { address: string | null; lang: Lang; token?: string };

function TransactionAddress({ address, lang, token }: AddressProps) {
  const [open, setOpen] = useState(false);
  const ru = lang === "ru";
  if (!address) return <span>{copy[lang].unknownAddress}</span>;
  const query = new URLSearchParams({ address });
  return <details className="min-w-0" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer break-all py-2 font-mono text-xs text-brand underline underline-offset-2"
      title={ru ? "Действия с адресом" : "Address actions"}>{address}</summary>
    {open && <div className="grid min-w-0 gap-2 rounded-lg border border-rule bg-paper p-2 text-sm">
      <GraphAddressCopy address={address} ru={ru} />
      <a className={link} href={href("/graphs/new?" + query, lang)} target="_blank" rel="noopener noreferrer">
        {ru ? "Открыть адрес на новом графе ↗" : "Open address in new graph ↗"}</a>
      <a className={link} href={href("/analysis/wallet?" + query, lang)} target="_blank" rel="noopener noreferrer">
        {ru ? "Перейти к проверке адреса ↗" : "Open wallet check ↗"}</a>
      {token && <WalletBlockAction showStatus token={token} address={address} lang={lang} />}
      <GraphWalletMonitor token={token} address={address} lang={lang} />
    </div>}
  </details>;
}

function AddressAmount({ amount, ...props }: AddressProps & { amount: string }) {
  return <div className="min-w-0">
    <p className="font-semibold">{amount}</p>
    <TransactionAddress {...props} />
  </div>;
}

function TransactionRows<Row>({ title, rows, render, more, empty }: {
  title: string; rows: Row[]; render: (row: Row) => ReactNode; more: string; empty?: string;
}) {
  const [limit, setLimit] = useState(20);
  return <section className={panel}>
    <h2 className="text-lg font-semibold">{title} <span className="text-sm font-normal text-ink-soft">· {rows.length}</span></h2>
    {!rows.length && empty && <p className="mt-2 text-sm text-ink-soft">{empty}</p>}
    <ol className="mt-2 divide-y divide-rule">{rows.slice(0, limit).map((row, index) => <li key={index} className="py-2 text-sm">{render(row)}</li>)}</ol>
    {rows.length > limit && <button type="button" onClick={() => setLimit(limit + 20)} className={`${link} mt-2 text-sm`}>{more}</button>}
  </section>;
}
