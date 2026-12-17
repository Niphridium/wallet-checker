"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { WalletBlockAction } from "./WalletBlockAction";
import { BitcoinWalletPatterns } from "./BitcoinOutputReview";
import { TronReportTransfers } from "./TronReportTransfers";
import { FundSources } from "@/components/FundSources";
import { AddressText } from "@/components/ui/AddressText";
import { RiskBadge, RiskScore, SeverityBadge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { SignInPrompt } from "@/components/ui/EmptyState";
import { Field, Input, Select } from "@/components/ui/Field";
import { MoreMenu } from "@/components/ui/MoreMenu";
import { Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";
import { Choice, NETWORK_CHOICES } from "@/programs/graph/Choice";
import { reportSourceQuery } from "@/lib/cases/report-source";
import { fundSourcePath, type SnapshotMode } from "@/lib/reports/fund-source-location";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { flagText, reportPresentation } from "@/lib/i18n/report";
import { transactionUrl } from "@/lib/risk/evidence";
import { directions, savedTransactions, type ReportDirection, type SavedRiskSnapshot, type SavedRiskSummary } from "@/lib/reports/saved-risk";
import type { Chain, RiskLevel, Severity } from "@/lib/risk/types";
import { useBrowserSession } from "@/lib/storage/use-session";
import { transactionSearchQuery } from "@/lib/transactions/model";
import { chainLabel } from "@/lib/chains/chain";
import { ownerFetch } from "@/lib/api/client";

/**
 * Отчёты → «Сохранённые» (раскладка 17.12): поиск по сохранённым отчётам — по адресу или по хешу транзакции внутри них, —
 * найденные отчёты строками с уровнем риска и сам отчёт ниже. «Разборы» открывают тот же отчёт через ReadRiskSnapshot.
 */
const directionLabel = {
  all: { ru: "Все", en: "All" },
  incoming: { ru: "Входящие", en: "Incoming" },
  outgoing: { ru: "Исходящие", en: "Outgoing" },
  self: { ru: "Без чистого входа или выхода", en: "No net inflow or outflow" },
};
const GRAVITY: Record<Severity, number> = { high: 3, medium: 2, low: 1, info: 0 };
type Search = { kind: "address" | "transaction"; chain: Chain; q: string; direction: ReportDirection; page: number };
type Matches = { reports: SavedRiskSummary[]; more: boolean; txId: string | null };
type InitialTransaction = { chain: Chain; hash: string };

export function SavedRiskReports({ url, publicKey, lang, initial, reportId }: {
  url: string; publicKey: string; lang: Lang; initial?: InitialTransaction; reportId?: string;
}) {
  const session = useBrowserSession(url, publicKey);
  if (session === undefined) return <p role="status" className="text-ink-soft">{lang === "ru" ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    const path = reportId ? `/risk-reports?report=${reportId}${initial ? `&${transactionSearchQuery(initial.chain, initial.hash)}` : ""}`
      : initial ? `/risk-reports?${transactionSearchQuery(initial.chain, initial.hash)}` : "/risk-reports";
    return <SignInPrompt lang={lang} next={path} what={lang === "ru" ? "Сохранённые отчёты" : "Saved reports"} />;
  }
  if (reportId) return <ReadRiskSnapshot key={`${session.user.id}:${reportId}`} id={reportId} token={session.access_token} lang={lang} transaction={initial} />;
  return <ReportSearch key={`${session.user.id}:${initial?.chain ?? ""}:${initial?.hash ?? ""}`} token={session.access_token} lang={lang} initial={initial} />;
}

export function ReadRiskSnapshot({ id, token, lang, transaction, sourcesBack, mode = "fund-sources" }: { id: string; token: string; lang: Lang; transaction?: InitialTransaction; sourcesBack?: string; mode?: SnapshotMode }) {
  const [snapshot, setSnapshot] = useState<SavedRiskSnapshot | null>();
  const ru = lang === "ru";
  useEffect(() => {
    const controller = new AbortController();
    void ownerFetch(`/api/risk-reports?id=${id}`, token, { signal: controller.signal })
      .then(async reply => {
        if (!reply.ok) throw new Error("Snapshot unavailable");
        const data: { snapshot: SavedRiskSnapshot } = await reply.json();
        if (!controller.signal.aborted) setSnapshot(data.snapshot);
      }).catch(() => { if (!controller.signal.aborted) setSnapshot(null); });
    return () => controller.abort();
  }, [id, token]);
  return <div className="space-y-3">
    <Link className="-ml-2 inline-flex tap items-center gap-2 rounded-field pr-3 pl-2 text-sm font-medium text-ink-soft hover:bg-surface-2 hover:text-ink" href={sourcesBack ?? href("/analysis/history", lang)}>
      <span aria-hidden>←</span>{sourcesBack ? (ru ? "Другой отчёт" : "Another report") : (ru ? "История проверок" : "Check history")}</Link>
    {snapshot === undefined ? <p role="status" className="text-ink-soft">{ru ? "Открываем сохранённый отчёт…" : "Opening saved report…"}</p>
      : snapshot && sourcesBack ? <SourceSnapshot token={token} snapshot={snapshot} lang={lang} mode={mode} />
      : snapshot ? <Snapshot token={token} snapshot={snapshot} direction="all" lang={lang}
        txId={transaction?.chain === snapshot.report.chain ? transaction.hash : undefined} />
        : <Notice kind="error" live>{ru ? "Сохранённый отчёт недоступен." : "Saved report is unavailable."}</Notice>}
  </div>;
}

/** A saved report in a list: the address, when and the risk; `action` opens it. */
export function SavedReportRow({ report, lang, action, showAddress = true }: { report: SavedRiskSummary; lang: Lang; action: ReactNode; showAddress?: boolean }) {
  const ru = lang === "ru";
  const coverage = report.complete === true ? (ru ? "полный охват" : "complete") : report.complete === false ? (ru ? "частичный охват" : "partial coverage") : undefined;
  return <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
    <div className="min-w-0 space-y-1">
      {showAddress && <p className="font-mono text-sm break-all" translate="no">{report.address}</p>}
      <p className={showAddress ? "type-meta text-ink-soft" : "font-medium"}>{[showAddress && chainLabel(report.chain), `${fmtDateTime(report.generated_at, lang)} UTC`,
        !showAddress && coverage].filter(Boolean).join(" · ")}</p>
      {!showAddress && <p className="type-meta break-all text-ink-soft">{report.id}</p>}
    </div>
    <div className="flex items-center gap-3">
      <Risk level={report.level} score={report.score} lang={lang} />
      {action}
    </div>
  </li>;
}

function Risk({ level, score, lang, size = "sm" }: { level: RiskLevel | null; score: number | null; lang: Lang; size?: "sm" | "md" }) {
  if (!level || score === null) return <RiskBadge level="unknown" lang={lang} size={size} />;
  if (size === "sm") return <RiskScore level={level} score={score} lang={lang} />;
  return <span className="inline-flex items-center gap-2"><RiskBadge level={level} lang={lang} /><span className="type-number">{score}</span></span>;
}

/** The head of a saved report: the network, the address, the risk, when and how it was checked, and its number. */
function SnapshotHead({ snapshot, lang, title }: { snapshot: SavedRiskSnapshot; lang: Lang; title: string }) {
  const ru = lang === "ru";
  const { report } = snapshot;
  const view = reportPresentation(report, lang, snapshot.id);
  return <header className="space-y-3">
    <p className="type-kicker">{title} · {view.network}</p>
    <AddressText value={report.address} copy lang={lang} />
    <p className="flex flex-wrap items-center gap-2"><Risk level={view.score === null ? null : report.level} score={view.score} lang={lang} size="md" />
      {view.score !== null && <span className="text-ink-soft">{ru ? "из 100" : "of 100"}</span>}</p>
    <p className="type-small text-ink-soft">{fmtDateTime(snapshot.generated_at, lang)}&nbsp;UTC · {view.methodology} · {typeof report.complete === "boolean"
      ? view.coverageStatus : (ru ? "Охват не указан" : "Coverage unrecorded")}</p>
    <p className="type-meta break-all text-ink-soft">{ru ? "Номер отчёта" : "Report ID"} · {snapshot.id}</p>
  </header>;
}

/** Two buttons beside the report — the graph and the blocklist (with its «Где встречался адрес?» link); the rest waits in «Ещё». */
function SnapshotActions({ token, snapshot, lang }: { token: string; snapshot: SavedRiskSnapshot; lang: Lang }) {
  const ru = lang === "ru";
  const query = reportSourceQuery({ kind: "saved", id: snapshot.id });
  return <div className="flex flex-wrap items-center gap-2">
    <ButtonLink size="sm" href={href(`/graphs/new?${query}`, lang)}>{ru ? "Открыть в графе" : "Open in graph"}</ButtonLink>
    <WalletBlockAction key={snapshot.id} token={token} address={snapshot.report.address} lang={lang} />
    {/* On a phone «Ещё» keeps to the right edge, so its list opens leftwards inside the screen. */}
    <div className="max-sm:ml-auto"><MoreMenu label={ru ? "Ещё" : "More"}>
      <ButtonLink variant="quiet" href={href(`/cases?${query}`, lang)}>{ru ? "Добавить в кейс" : "Add to case"}</ButtonLink>
      <ButtonLink variant="quiet" href={`${href("/account", lang)}?report=${snapshot.id}#saved-report`}>
        {ru ? "Открыть на странице «Сегодня»" : "Open on the Today page"}</ButtonLink>
    </MoreMenu></div>
  </div>;
}

/** A part of a saved report, which is one card: parts are divided by a line. */
function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return <section aria-labelledby={id} className="space-y-3 border-t border-rule pt-5">
    <h3 id={id} className="type-h3">{title}</h3>
    {children}
  </section>;
}

function SourceSnapshot({ token, snapshot, lang, mode }: { token: string; snapshot: SavedRiskSnapshot; lang: Lang; mode: SnapshotMode }) {
  const ru = lang === "ru";
  const { report } = snapshot;
  return <article className="space-y-5 rounded-card border border-rule bg-surface p-4 sm:p-5">
    <SnapshotHead snapshot={snapshot} lang={lang} title={ru ? "Сохранённый отчёт" : "Saved report"} />
    <SnapshotActions token={token} snapshot={snapshot} lang={lang} />
    {mode === "coinjoin" ? <Part title={ru ? "Признаки CoinJoin" : "CoinJoin patterns"}>{report.chain === "bitcoin" ? <BitcoinWalletPatterns report={report} lang={lang} />
      : <p>{ru ? "Для этого разбора нужен сохранённый отчёт Bitcoin." : "This review requires a saved Bitcoin report."}</p>}</Part>
      : <FundSources report={report} lang={lang} outgoing={mode === "fund-destinations"} />}
    <Link className="link inline-flex tap items-center text-sm font-medium" href={href(`/risk-reports?report=${snapshot.id}`, lang)}>
      {ru ? "Открыть полный отчёт" : "Open full report"}
    </Link>
  </article>;
}

function ReportSearch({ token, lang, initial }: { token: string; lang: Lang; initial?: InitialTransaction }) {
  const ru = lang === "ru";
  const [form, setForm] = useState<Search>({ kind: initial ? "transaction" : "address", chain: initial?.chain ?? "tron",
    q: initial?.hash ?? "", direction: "all", page: 0 });
  const [query, setQuery] = useState<Search>();
  const [matches, setMatches] = useState<Matches>();
  const [snapshot, setSnapshot] = useState<SavedRiskSnapshot>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function request<T>(params: URLSearchParams): Promise<T> {
    const response = await ownerFetch(`/api/risk-reports?${params}`, token);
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
          ? (ru ? "Хеш транзакции — 64 знака: цифры и буквы a–f." : "A transaction hash is 64 characters: digits and letters a–f.")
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
      setMessage(ru ? "Не удалось открыть сохранённый отчёт." : "Could not open the saved report.");
    } finally { setBusy(false); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void search({ ...form, page: 0 });
  }

  return <div className="space-y-6">
    <Panel as="section" title={ru ? "Найти сохранённый отчёт" : "Find a saved report"} titleId="report-search">
      <form onSubmit={submit} className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <Choice name="kind" label={ru ? "Что ищем" : "Search by"} value={form.kind} onChange={kind => setForm({ ...form, kind, q: "" })}
            options={[{ value: "address", label: ru ? "Адрес" : "Address" }, { value: "transaction", label: ru ? "Хеш транзакции" : "Transaction hash" }]} />
          <Choice name="chain" label={ru ? "Сеть" : "Network"} value={form.chain} options={NETWORK_CHOICES} onChange={chain => setForm({ ...form, chain })} />
        </div>
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_16rem]">
          <Field label={form.kind === "address" ? (ru ? "Адрес кошелька" : "Wallet address") : (ru ? "Хеш транзакции" : "Transaction hash")}>
            <Input mono required name="q" value={form.q} maxLength={100} autoComplete="off" spellCheck={false}
              placeholder={form.kind === "address" ? (form.chain === "tron" ? "T…" : "bc1… / 1… / 3…") : (ru ? "64 знака" : "64 characters")}
              onChange={event => setForm({ ...form, q: event.target.value })} />
          </Field>
          <Field label={ru ? "Переводы в отчёте" : "Transfers in the report"}>
            <Select value={form.direction} onChange={event => setForm({ ...form, direction: event.target.value as ReportDirection })}>
              {directions.map(direction => <option key={direction} value={direction}>{directionLabel[direction][lang]}</option>)}
            </Select>
          </Field>
        </div>
        <Button type="submit" variant="primary" className="max-sm:w-full" loading={busy} loadingLabel={ru ? "Ищем…" : "Searching…"} disabled={!form.q.trim()}>
          {ru ? "Найти отчёты" : "Find reports"}</Button>
      </form>
    </Panel>
    <div aria-live="polite" className="empty:hidden">{message && <Notice kind="warn">{message}</Notice>}</div>
    {matches && <Panel as="section" title={ru ? "Найденные отчёты" : "Reports found"} titleId="report-matches">
      {/* Found by an address, every report is of that address: it is shown once, above the rows. */}
      {query?.kind === "address" && matches.reports[0] && <p className="font-mono text-sm break-all text-ink-soft" translate="no">{matches.reports[0].address}</p>}
      {matches.reports.length ? <ul className="divide-y divide-rule">{matches.reports.map(report => <SavedReportRow key={report.id} report={report} lang={lang}
        showAddress={query?.kind !== "address"} action={<Button variant="quiet" size="sm" disabled={busy} onClick={() => void open(report.id)}>{ru ? "Открыть" : "Open"}<ChevronRight aria-hidden className="-ml-1.5 size-4" /></Button>} />)}</ul>
        : <p className="text-ink-soft">{ru ? "По этому запросу сохранённых отчётов нет." : "No saved reports match this search."}</p>}
      {query && (query.page > 0 || matches.more) && <div className="mt-3 flex gap-2">
        <Button size="sm" disabled={busy || query.page === 0} onClick={() => void search({ ...query, page: query.page - 1 })}>{ru ? "Назад" : "Previous"}</Button>
        <Button size="sm" disabled={busy || !matches.more} onClick={() => void search({ ...query, page: query.page + 1 })}>{ru ? "Далее" : "Next"}</Button>
      </div>}
    </Panel>}
    {query && snapshot && <Snapshot token={token} snapshot={snapshot} direction={query.direction} txId={matches?.txId} lang={lang} />}
  </div>;
}

function Snapshot({ token, snapshot, direction, txId, lang }: {
  token: string;
  snapshot: SavedRiskSnapshot; direction: ReportDirection; txId?: string | null; lang: Lang;
}) {
  const ru = lang === "ru";
  const { report } = snapshot;
  const transactions = savedTransactions(report, direction, txId ?? undefined);
  const flags = [...report.flags].sort((a, b) => GRAVITY[b.severity] - GRAVITY[a.severity]);
  const analyses = (["fund-destinations", ...report.chain === "bitcoin" ? ["coinjoin" as const] : []] as const)
    .map(mode => ({ mode, path: href(fundSourcePath({ chain: report.chain, address: report.address, report: snapshot.id, page: 0, mode }), lang) }));
  return <article className="space-y-5 rounded-card border border-rule bg-surface p-4 sm:p-5">
    <SnapshotHead snapshot={snapshot} lang={lang} title={ru ? "Сохранённый отчёт" : "Saved report"} />
    <SnapshotActions token={token} snapshot={snapshot} lang={lang} />
    {flags.length > 0 && <Part title={ru ? "Факторы и наблюдения" : "Factors and observations"}>
      <ul className="divide-y divide-rule">{flags.map((flag, index) => {
        const text = flagText(flag, lang, report.chain);
        return <li key={`${flag.code}:${index}`} className="flex items-start justify-between gap-3 py-3">
          <div className="min-w-0"><p className="text-sm font-medium">{text.title}</p>{text.detail && <p className="type-small text-ink-soft">{text.detail}</p>}</div>
          <SeverityBadge severity={flag.severity} lang={lang} />
        </li>;
      })}</ul>
    </Part>}
    <FundSources report={report} lang={lang} />
    <div className="flex flex-wrap gap-2">{analyses.map(({ mode, path }) => <ButtonLink key={mode} size="sm" href={path}>
      {mode === "coinjoin" ? (ru ? "Признаки CoinJoin" : "CoinJoin patterns") : (ru ? "Куда ушли средства" : "Fund destinations")}</ButtonLink>)}</div>
    <Part title={ru ? "Ваша политика" : "Your policy"}>
      <p className="type-small text-ink-soft">{ru ? "Схема из раздела «Схемы» решает, что делать с этим отчётом; итог — ваша политика, не оценка сервиса."
        : "A scheme from «Schemes» decides what to do with this report; its outcome is your policy, not the service's rating."}</p>
      <Link className="link inline-flex tap items-center text-sm font-medium" href={`${href("/runs", lang)}?report=${snapshot.id}`}>{ru ? "Запустить политику" : "Run a policy"}</Link>
    </Part>
    <Part title={`${ru ? "Транзакции" : "Transactions"} · ${directionLabel[direction][lang]}`}>
      {report.chain === "tron" ? <TronReportTransfers key={snapshot.id} lang={lang} address={report.address} evidence={report.evidence ?? []}
        native={report.nativeTrxHistory} conflicts={report.tronTransferConflicts} usdtUnavailable={report.facts.historyStatus === "error"} direction={direction} hash={txId ?? undefined} />
        : transactions.length ? <ul className="divide-y divide-rule">
          {transactions.map((tx, index) => <li key={`${tx.txId}:${index}`} className="py-2 text-sm">
            <a className="link inline-flex tap items-center font-mono break-all" href={transactionUrl(tx)} target="_blank" rel="noreferrer">{tx.txId}</a>
            <p className="type-small text-ink-soft">
              {directionLabel[tx.direction]?.[lang] ?? "—"} · {tx.amount} {tx.asset}
              {tx.timestamp ? ` · ${fmtDateTime(new Date(tx.timestamp).toISOString(), lang)} UTC` : ""}
            </p>
          </li>)}
        </ul> : <p className="type-small text-ink-soft">{ru ? "В отчёте нет транзакций для этого фильтра." : "No transactions in this report match the filter."}</p>}
    </Part>
  </article>;
}
