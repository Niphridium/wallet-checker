"use client";

import { ReportRuleBuilder } from "@/components/ReportRuleBuilder";
import { decisionFacts } from "@/lib/risk/decision-rules";
import type { ProfileAccount } from "@/lib/risk/personal-profile";
import { SnapshotRiskProfile } from "./SnapshotRiskProfile";
import { WalletBlockAction } from "./WalletBlockAction";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { BitcoinWalletPatterns } from "./BitcoinOutputReview";
import { fundSourcePath, type SnapshotMode } from "@/lib/reports/fund-source-location";
import { TronReportTransfers } from "./TronReportTransfers";
import { FundSources } from "@/components/FundSources";
import { ReportInvestigationLinks } from "@/components/ReportInvestigationLinks";
import { fmtDateTime, getDict, href, type Lang } from "@/lib/i18n";
import { flagText, reportPresentation } from "@/lib/i18n/report";
import { transactionUrl } from "@/lib/risk/evidence";
import { directions, savedTransactions, type ReportDirection, type SavedRiskSnapshot, type SavedRiskSummary } from "@/lib/reports/saved-risk";
import type { Chain } from "@/lib/risk/types";
import { useBrowserSession } from "@/lib/storage/use-session";
import { transactionSearchQuery } from "@/lib/transactions/model";

const button = "rounded-lg border border-rule px-4 py-2 text-sm hover:border-brand disabled:opacity-50";
const field = "mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm";
const directionLabel = {
  all: { ru: "Все", en: "All" },
  incoming: { ru: "Входящие", en: "Incoming" },
  outgoing: { ru: "Исходящие", en: "Outgoing" },
  self: { ru: "Без чистого входа или выхода", en: "No net inflow or outflow" },
};
type Search = { kind: "address" | "transaction"; chain: Chain; q: string; direction: ReportDirection; page: number };
type Matches = { reports: SavedRiskSummary[]; more: boolean; txId: string | null };
type InitialTransaction = { chain: Chain; hash: string };

export function SavedRiskReports({ url, publicKey, lang, initial, reportId, settings }: {
  url: string; publicKey: string; lang: Lang; initial?: InitialTransaction; reportId?: string; settings?: boolean;
}) {
  const session = useBrowserSession(url, publicKey);
  if (session === undefined) return <p role="status">{lang === "ru" ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    const path = href(settings ? "/settings/risk" : reportId ? `/risk-reports?report=${reportId}${initial ? `&${transactionSearchQuery(initial.chain, initial.hash)}` : ""}`
      : initial ? `/risk-reports?${transactionSearchQuery(initial.chain, initial.hash)}` : "/risk-reports", lang);
    return <a className={button} href={`${href("/account", lang)}?${new URLSearchParams({ next: path })}`}>{lang === "ru" ? "Войти через кабинет" : "Sign in through your account"}</a>;
  }
  const account = { url, publicKey, owner: session.user.id };
  if (settings) return <SnapshotRiskProfile key={session.user.id} settings account={account} token={session.access_token} lang={lang} />;
  if (reportId) return <ReadRiskSnapshot account={account} key={`${session.user.id}:${reportId}`} id={reportId} token={session.access_token} lang={lang} transaction={initial} />;
  return <ReportSearch account={account} key={`${session.user.id}:${initial?.chain ?? ""}:${initial?.hash ?? ""}`} token={session.access_token} lang={lang} initial={initial} />;
}

export function ReadRiskSnapshot({ account, id, token, lang, transaction, sourcesBack, mode = "fund-sources" }: { account?: ProfileAccount; id: string; token: string; lang: Lang; transaction?: InitialTransaction; sourcesBack?: string; mode?: SnapshotMode }) {
  const [snapshot, setSnapshot] = useState<SavedRiskSnapshot | null>();
  const ru = lang === "ru";
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/risk-reports?id=${id}`, { cache: "no-store", signal: controller.signal, headers: { Authorization: `Bearer ${token}` } })
      .then(async reply => {
        if (!reply.ok) throw new Error("Snapshot unavailable");
        const data: { snapshot: SavedRiskSnapshot } = await reply.json();
        if (!controller.signal.aborted) setSnapshot(data.snapshot);
      }).catch(() => { if (!controller.signal.aborted) setSnapshot(null); });
    return () => controller.abort();
  }, [id, token]);
  return <div className="space-y-3">
    <Link className="text-sm text-brand underline" href={sourcesBack ?? href("/analysis/history", lang)}>{sourcesBack
      ? (ru ? "К выбору снимка" : "Choose another snapshot") : (ru ? "История анализов" : "Analysis history")}</Link>
    {snapshot === undefined ? <p role="status">{ru ? "Открываем снимок…" : "Opening snapshot…"}</p>
      : snapshot && sourcesBack ? <SourceSnapshot token={token} snapshot={snapshot} lang={lang} mode={mode} />
      : snapshot ? <Snapshot account={account} token={token} snapshot={snapshot} direction="all" lang={lang}
        txId={transaction?.chain === snapshot.report.chain ? transaction.hash : undefined} />
        : <p role="alert" className="text-warn">{ru ? "Сохранённый отчёт недоступен." : "Saved report is unavailable."}</p>}
  </div>;
}

function SourceSnapshot({ token, snapshot, lang, mode }: { token: string; snapshot: SavedRiskSnapshot; lang: Lang; mode: SnapshotMode }) {
  const { report } = snapshot;
  const view = reportPresentation(report, lang, snapshot.id);
  return <section className="glass space-y-3 rounded-xl p-5">
    <p className="break-all font-mono text-sm">{view.network} · {report.address}</p>
    <p className="text-sm text-ink-soft">{fmtDateTime(snapshot.generated_at, lang)} UTC · {typeof report.complete === "boolean" ? view.coverageStatus
      : (lang === "ru" ? "Охват не указан" : "Coverage unrecorded")} · {view.historyWindow}</p>
    <p className="break-all text-xs text-ink-soft">{lang === "ru" ? "ID снимка" : "Snapshot ID"} · {snapshot.id}</p>
    {mode === "coinjoin" ? report.chain === "bitcoin" ? <BitcoinWalletPatterns report={report} lang={lang} />
      : <p>{lang === "ru" ? "Для этого разбора нужен снимок Bitcoin." : "This review requires a Bitcoin snapshot."}</p>
      : <FundSources report={report} lang={lang} showHeading={false} outgoing={mode === "fund-destinations"} />}
    {mode !== "fund-sources" && <ReportInvestigationLinks lang={lang} source={{ kind: "saved", id: snapshot.id }} />}
    <WalletBlockAction key={snapshot.id} token={token} address={report.address} lang={lang} />
    <Link className="inline-block text-sm text-brand underline" href={href(`/risk-reports?report=${snapshot.id}`, lang)}>
      {lang === "ru" ? "Открыть полный отчёт" : "Open full report"}
    </Link>
  </section>;
}

function ReportSearch({ account, token, lang, initial }: { account: ProfileAccount; token: string; lang: Lang; initial?: InitialTransaction }) {
  const ru = lang === "ru";
  const d = getDict(lang);
  const [form, setForm] = useState<Search>({ kind: initial ? "transaction" : "address", chain: initial?.chain ?? "tron",
    q: initial?.hash ?? "", direction: "all", page: 0 });
  const [query, setQuery] = useState<Search>();
  const [matches, setMatches] = useState<Matches>();
  const [snapshot, setSnapshot] = useState<SavedRiskSnapshot>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function request<T>(params: URLSearchParams): Promise<T> {
    const response = await fetch(`/api/risk-reports?${params}`, {
      cache: "no-store", headers: { Authorization: `Bearer ${token}` },
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error);
    return body;
  }

  async function search(next: Search) {
    setBusy(true);
    setMessage("");
    setSnapshot(undefined);
    setMatches(undefined);
    try {
      setMatches(await request<Matches>(new URLSearchParams({ ...next, page: String(next.page) })));
      setQuery(next);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      setMessage(code === "invalid_address"
        ? (ru ? "Проверьте адрес и выбранную сеть." : "Check the address and selected network.")
        : code === "invalid_hash"
          ? (ru ? "Введите хеш транзакции из 64 шестнадцатеричных символов." : "Enter a 64-character hexadecimal transaction hash.")
          : (ru ? "Поиск отчётов сейчас недоступен." : "Report search is currently unavailable."));
    } finally { setBusy(false); }
  }

  async function open(id: string) {
    setBusy(true);
    setMessage("");
    setSnapshot(undefined);
    try {
      setSnapshot((await request<{ snapshot: SavedRiskSnapshot }>(new URLSearchParams({ id }))).snapshot);
    } catch {
      setMessage(ru ? "Не удалось открыть сохранённый снимок." : "Could not open the saved snapshot.");
    } finally { setBusy(false); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void search({ ...form, page: 0 });
  }

  return <div className="space-y-5">
    <form onSubmit={submit} className="glass grid grid-cols-1 gap-3 rounded-xl p-5 sm:grid-cols-2 lg:grid-cols-[auto_auto_minmax(0,1fr)_auto_auto] lg:items-end">
      <label className="text-sm">{ru ? "Тип поиска" : "Search by"}
        <select className={field} value={form.kind} onChange={event => setForm({ ...form, kind: event.target.value as Search["kind"], q: "" })}>
          <option value="address">{ru ? "Адрес" : "Address"}</option>
          <option value="transaction">{ru ? "Хеш транзакции" : "Transaction hash"}</option>
        </select>
      </label>
      <label className="text-sm">{ru ? "Сеть" : "Network"}
        <select className={field} value={form.chain} onChange={event => setForm({ ...form, chain: event.target.value as Chain })}>
          <option value="tron">TRON</option><option value="bitcoin">BTC</option>
        </select>
      </label>
      <label className="min-w-0 text-sm sm:col-span-2 lg:col-span-1">
        {form.kind === "address" ? (ru ? "Адрес кошелька" : "Wallet address") : (ru ? "Хеш транзакции" : "Transaction hash")}
        <input className={`${field} font-mono`} value={form.q} maxLength={100} required onChange={event => setForm({ ...form, q: event.target.value })} />
      </label>
      <label className="text-sm">{ru ? "Направление" : "Direction"}
        <select className={field} value={form.direction} onChange={event => setForm({ ...form, direction: event.target.value as ReportDirection })}>
          {directions.map(direction => <option key={direction} value={direction}>{directionLabel[direction][lang]}</option>)}
        </select>
      </label>
      <button className={button} disabled={busy || !form.q.trim()}>{ru ? "Найти отчёты" : "Find reports"}</button>
    </form>
    {busy && <p role="status">{ru ? "Загружаем сохранённые данные…" : "Loading saved data…"}</p>}
    {message && <p role="status" className="text-warn">{message}</p>}
    {matches && <section className="glass rounded-xl p-5">
      <h2 className="text-lg font-semibold">{ru ? "Сохранённые отчёты" : "Saved reports"}</h2>
      {!matches.reports.length && <p className="mt-2 text-sm text-ink-soft">{ru ? "По этому запросу сохранённых отчётов нет." : "No saved reports match this search."}</p>}
      <ul className="divide-y divide-rule">
        {matches.reports.map(report => <li key={report.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0">
            <p className="break-all font-mono text-sm">{report.chain === "tron" ? "TRON" : "BTC"} · {report.address}</p>
            <p className="text-sm text-ink-soft">{fmtDateTime(report.generated_at, lang)} UTC · {report.level && report.score !== null
              ? `${d.level[report.level]} · ${report.score}/100` : (ru ? "Недостаточно данных" : "Insufficient data")}</p>
          </div>
          <button className={button} disabled={busy} onClick={() => void open(report.id)}>{ru ? "Открыть снимок" : "Open snapshot"}</button>
        </li>)}
      </ul>
      {query && (query.page > 0 || matches.more) && <div className="mt-2 flex gap-2">
        <button className={button} disabled={busy || query.page === 0} onClick={() => void search({ ...query, page: query.page - 1 })}>{ru ? "Назад" : "Previous"}</button>
        <button className={button} disabled={busy || !matches.more} onClick={() => void search({ ...query, page: query.page + 1 })}>{ru ? "Далее" : "Next"}</button>
      </div>}
    </section>}
    {query && snapshot && <Snapshot account={account} token={token} snapshot={snapshot} direction={query.direction} txId={matches?.txId} lang={lang} />}
  </div>;
}

function Snapshot({ account, token, snapshot, direction, txId, lang }: {
  token: string;
  account?: ProfileAccount; snapshot: SavedRiskSnapshot; direction: ReportDirection; txId?: string | null; lang: Lang;
}) {
  const ru = lang === "ru";
  const { report } = snapshot;
  const summary = reportPresentation(report, lang, snapshot.id);
  const transactions = savedTransactions(report, direction, txId ?? undefined);
  return <section className="glass space-y-4 rounded-xl p-5">
    <div>
      <h2 className="text-xl font-semibold">{ru ? "Снимок отчёта" : "Report snapshot"}</h2>
      <p className="mt-1 break-all font-mono text-sm">{summary.network} · {report.address}</p>
      <p className="mt-1 text-sm text-ink-soft">{ru ? "ID снимка" : "Snapshot ID"} · <code className="break-all">{snapshot.id}</code></p>
      <p className="mt-1 text-sm text-ink-soft">{fmtDateTime(snapshot.generated_at, lang)} UTC · {summary.methodology}</p>
      <p className="mt-1 text-sm text-ink-soft">{summary.coverageStatus}</p>
      <p className="mt-1 font-semibold">{summary.score === null
        ? (ru ? "Недостаточно данных" : "Insufficient data") : `${getDict(lang).level[report.level]} · ${summary.score}/100`}</p>
    </div>
    <div className="flex flex-wrap gap-2">
      <ReportInvestigationLinks lang={lang} source={{ kind: "saved", id: snapshot.id }} />
      <WalletBlockAction key={snapshot.id} token={token} address={report.address} lang={lang} />
    </div>
    <ReportRuleBuilder key={`rules-${snapshot.id}`} facts={decisionFacts(report)} lang={lang} saved={{ id: snapshot.id, token }} />
    {account && <SnapshotRiskProfile key={snapshot.id} account={account} token={token} lang={lang} report={report} />}
    {report.flags.length > 0 && <section className="border-t border-rule pt-3">
      <h3 className="font-semibold">{ru ? "Факторы и наблюдения сохранённого отчёта" : "Saved risk factors and observations"}</h3>
      <ul className="mt-2 space-y-2 text-sm">{report.flags.map(flag => {
        const text = flagText(flag, lang, report.chain);
        return <li key={flag.code}><p>{text.title}</p>{text.detail && <p className="text-ink-soft">{text.detail}</p>}</li>;
      })}</ul>
    </section>}
    <FundSources report={report} lang={lang} />
    {report.chain === "bitcoin" && <Link className="block text-sm text-brand underline" href={href(fundSourcePath({ chain: report.chain,
      address: report.address, report: snapshot.id, page: 0, mode: "coinjoin" }), lang)}>{ru ? "Признаки CoinJoin" : "CoinJoin patterns"}</Link>}
    <Link className="inline-block text-sm text-brand underline" href={href(fundSourcePath({ chain: report.chain,
      address: report.address, report: snapshot.id, page: 0, mode: "fund-destinations" }), lang)}>
      {ru ? "Куда ушли средства" : "Fund destinations"}
    </Link>
    <section className="border-t border-rule pt-3">
      <h3 className="font-semibold">{ru ? "Транзакции" : "Transactions"} · {directionLabel[direction][lang]}</h3>
      {report.chain === "tron" ? <TronReportTransfers key={snapshot.id} lang={lang} address={report.address} evidence={report.evidence ?? []}
        native={report.nativeTrxHistory} conflicts={report.tronTransferConflicts} usdtUnavailable={report.facts.historyStatus === "error"} direction={direction} hash={txId ?? undefined} /> : <>
      {!transactions.length && <p className="mt-2 text-sm text-ink-soft">{ru ? "В снимке нет транзакций для этого фильтра." : "No transactions in this snapshot match the filter."}</p>}
      <ul className="mt-1 divide-y divide-rule">
        {transactions.map((tx, index) => <li key={`${tx.txId}:${index}`} className="py-2 text-sm">
          <a className="break-all font-mono text-brand underline" href={transactionUrl(tx)} target="_blank" rel="noreferrer">{tx.txId}</a>
          <p className="text-ink-soft">
            {directionLabel[tx.direction]?.[lang] ?? "—"} · {tx.amount} {tx.asset}
            {tx.timestamp ? ` · ${fmtDateTime(new Date(tx.timestamp).toISOString(), lang)} UTC` : ""}
          </p>
        </li>)}
      </ul>
      </>}
    </section>
    <a className="text-sm text-brand underline" href={`${href("/account", lang)}?report=${snapshot.id}#saved-report`}>
      {ru ? "Открыть снимок в кабинете" : "Open snapshot in account"}
    </a>
  </section>;
}
