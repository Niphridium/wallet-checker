import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { EntityCard } from "@/components/EntitySection";
import { Evidence } from "@/components/Evidence";
import { Hint } from "@/components/Hint";
import { PersonalMatches } from "@/components/PersonalMatches";
import { RelationGraph } from "@/components/RelationGraph";
import { ReportActions } from "@/components/ReportActions";
import { RiskScale } from "@/components/RiskScale";
import { AddressText } from "@/components/ui/AddressText";
import { Badge, RiskBadge } from "@/components/ui/Badge";
import { ButtonLink, buttonClass } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { Disclosure } from "@/components/ui/Disclosure";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { mayBuildFromLink } from "@/lib/api/cross-site";
import { validateAddress } from "@/lib/chains/address";
import { chainLabel } from "@/lib/chains/chain";
import { fmtBalance, fmtDate, fmtDateTime, fmtUsdt, getDict, href, type Lang } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { addressErrorText, adviceFor, findingsSummary, flagText, partialAdvice, reportPresentation, riskEvidenceItems, usdtTotalsAvailable, verdictText } from "@/lib/i18n/report";
import { clientIp, LIMITS, rateLimit } from "@/lib/rate-limit";
import { buildReport } from "@/lib/risk/engine";
import { buildGraph } from "@/lib/risk/graph";
import type { Counterparty, RiskFlag, RiskReport, Severity } from "@/lib/risk/types";
import { isCheckId, readCheckSnapshot, storeCheckSnapshot } from "@/lib/storage/check-snapshots";
import { storageConfigured } from "@/lib/storage/server";
import { RetryButton } from "./RetryButton";

// Страница отчёта всегда динамическая (адрес в URL): язык берём из params при запросе,
// а сама проверка стримится внутри <Suspense>.
export const instant = false;
// The report is built here; TronGrid suspension waits are bounded for this limit (src/lib/tron/client.ts).
export const maxDuration = 300;

// engine.ts and bitcoin-engine.ts keep the 12 largest counterparties; a full table gets a footnote.
const COUNTERPARTY_CAP = 12;
const VERDICT_TONE = { low: "safe", medium: "warn", high: "danger", unknown: "unknown" } as const;
const SEVERITY: Record<Severity, { dot: string; tone: "danger" | "warn" | "neutral" }> = {
  high: { dot: "bg-danger", tone: "danger" },
  medium: { dot: "bg-warn", tone: "warn" },
  low: { dot: "bg-unknown", tone: "neutral" },
  info: { dot: "border border-ink-mute", tone: "neutral" },
};
const SOURCE_TONE = { checked: "neutral", unavailable: "warn", error: "danger", unknown: "unknown" } as const;

export async function generateMetadata({ params }: PageProps<"/[lang]/report/[id]">): Promise<Metadata> {
  const lang = await langFrom(params);
  return { title: getDict(lang).report.metaTitle, robots: { index: false } };
}

export default async function ReportPage(props: PageProps<"/[lang]/report/[id]">) {
  const lang = await langFrom(props.params);
  const d = getDict(lang);
  return (
    <div className="mx-auto w-full max-w-6xl px-5 pb-16 sm:px-7">
      <Link href={href("/", lang)} className="mt-4 inline-flex min-h-11 items-center gap-2 text-sm text-ink-soft transition-colors duration-150 hover:text-ink">
        <span aria-hidden>←</span>{d.report.back}
      </Link>
      <Suspense fallback={<ReportSkeleton lang={lang} />}>
        <ReportContent lang={lang} params={props.params} searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function ReportSkeleton({ lang }: { lang: Lang }) {
  const r = getDict(lang).report;
  return (
    <div aria-busy="true" className="mt-4">
      <Panel>
        <h1 className="type-h1">{r.loadingTitle}</h1>
        <p className="mt-2 text-ink-soft">{r.loadingHint}</p>
        <div aria-hidden className="mt-6 space-y-3 motion-safe:animate-pulse">
          <div className="h-7 w-32 rounded-full bg-surface-2" />
          <div className="h-9 w-3/4 rounded bg-surface-2" />
          <div className="h-2 w-full rounded-full bg-surface-2" />
        </div>
        <ul className="mt-6 space-y-2 text-sm text-ink-soft">
          {r.loadingSteps.map((step) => <li key={step}>{step}</li>)}
        </ul>
      </Panel>
    </div>
  );
}

async function ReportContent({
  lang,
  params,
  searchParams,
}: {
  lang: Lang;
  params: Promise<{ lang: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const d = getDict(lang);
  const { id } = await params;
  if (isCheckId(id)) {
    // Each view is a database read; one client may not page through stored checks without limit.
    const view = rateLimit(`view:${clientIp(await headers())}`, LIMITS.reportView);
    if (!view.ok) return <RateLimited lang={lang} limit={LIMITS.reportView} retryAfter={view.retryAfter} />;
    const snapshot = await readCheckSnapshot(id).catch(() => undefined);
    if (snapshot) return <Report report={snapshot.report} lang={lang} />;
    return <ReportUnavailable lang={lang} missing={snapshot === null} />;
  }
  const { fresh } = await searchParams;
  const check = await validateAddress(decodeURIComponent(id));

  if (!check.ok) {
    return (
      <PageHeader title={d.report.invalidTitle} purpose={addressErrorText(check, lang)}
        action={<ButtonLink variant="primary" href={href("/", lang)}>{d.report.invalidCta}</ButtonLink>} />
    );
  }

  const requestHeaders = await headers();
  // Another site's image, frame or prefetch of this link must not spend provider credits or store a snapshot.
  if (!mayBuildFromLink(requestHeaders)) {
    return (
      <PageHeader title={d.report.startTitle} purpose={d.report.startText}
        action={<a href={href(`/report/${encodeURIComponent(check.address)}`, lang)} className={buttonClass("primary")}>{d.report.startCheck}</a>} />
    );
  }
  const rl = rateLimit(`check:${clientIp(requestHeaders)}`, LIMITS.check);
  if (!rl.ok) return <RateLimited lang={lang} limit={LIMITS.check} retryAfter={rl.retryAfter} />;

  const report = await buildReport(check.address, { fresh: fresh === "1" });
  const snapshot = await storeCheckSnapshot(report).catch(() => undefined);
  if (!snapshot) return <ReportUnavailable lang={lang} missing={false} />;
  redirect(href(`/report/${snapshot.report.id}`, lang));
}

function ReportUnavailable({ lang, missing }: { lang: Lang; missing: boolean }) {
  const u = getDict(lang).report.unavailable;
  return (
    <PageHeader title={missing ? u.missingTitle : u.failedTitle} purpose={missing ? u.missingText : u.failedText}
      action={<ButtonLink variant="primary" href={href("/", lang)}>{u.cta}</ButtonLink>} />
  );
}

function RateLimited({ lang, limit, retryAfter }: { lang: Lang; limit: number; retryAfter: number }) {
  const r = getDict(lang).report;
  return (
    <>
      <PageHeader title={r.rateLimitTitle} />
      <Notice kind="warn" action={<RetryButton retryAfter={retryAfter} lang={lang} />}>
        {r.rateLimitText(limit, retryAfter)}
      </Notice>
    </>
  );
}

/* ------------------------------------------------------------------ */

function Report({ report, lang }: { report: RiskReport; lang: Lang }) {
  const d = getDict(lang);
  const r = d.report;
  const btc = report.chain === "bitcoin";
  const owner = storageConfigured() ? { url: process.env.SUPABASE_URL!, publicKey: process.env.SUPABASE_PUBLISHABLE_KEY! } : undefined;
  const summary = reportPresentation(report, lang);
  const { risks, notes } = summary;
  const advice = adviceFor(report, lang);
  const verdict = verdictText(report, lang);
  // Заголовок — первая фраза вердикта, остальное — строкой ниже.
  const cut = verdict.indexOf(". ");
  const headline = cut < 0 ? verdict : verdict.slice(0, cut + 1);
  const level = report.verdict === "insufficient" ? "unknown" : report.level;
  const trxPartial = report.nativeTrxHistory?.status === "partial";
  const unchecked = summary.sources.filter((s) => s.status !== "checked");
  const services = summary.sources.find((s) => s.id === "services");
  // Каталог не загружен — это видно в строке источника; здесь — только «совпадений нет».
  const noServiceMatches = services?.status === "checked" && !report.flags.some((f) => f.source === "services");

  const adviceBody = (
    <>
      <p className="font-semibold first-letter:uppercase">{advice.title}</p>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-ink-soft">
        {advice.steps.map((step) => <li key={step}>{step}</li>)}
      </ul>
    </>
  );

  return (
    <>
      <div className="mt-2">
        <p className="type-kicker">{r.kicker} · <span className="whitespace-nowrap">{summary.network}</span></p>
        <p className="mt-3 text-sm text-ink-mute">{r.addressHint}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-4">
          <span translate="no" className="min-w-0 text-lg">
            <AddressText value={report.address} groups copy lang={lang} />
          </span>
          <a href={btc ? `https://blockstream.info/address/${report.address}` : `https://tronscan.org/#/address/${report.address}`}
            target="_blank" rel="noreferrer" className="link inline-flex min-h-11 items-center gap-1 text-sm">
            {btc ? r.explorer.bitcoin : r.explorer.tron}<span aria-hidden>↗</span>
          </a>
        </div>
        <p className="type-small mt-1 text-ink-mute">{r.checkedLine(fmtDateTime(report.generatedAt, lang), report.id)}</p>
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <Panel tone={VERDICT_TONE[level]}>
          <RiskBadge level={level} lang={lang} />
          <h1 className="type-h1 mt-3 text-balance">{headline}</h1>
          {cut >= 0 && <p className="mt-2 text-ink-soft">{verdict.slice(cut + 2)}</p>}
          {summary.score !== null && (
            <div className="mt-5">
              <p className="flex items-baseline gap-2">
                <span className="type-score tabular-nums">{summary.score}</span>
                <span className="text-ink-soft">{r.outOf}</span>
              </p>
              <div className="mt-2 max-w-md">
                <RiskScale score={summary.score} lang={lang} />
              </div>
            </div>
          )}
          <p className="mt-4 text-sm text-ink-soft">{findingsSummary(report, lang)}</p>
        </Panel>
        <Panel as="section" title={r.adviceTitle} titleId="advice-title">
          {owner ? <PersonalMatches checkId={report.id} url={owner.url} publicKey={owner.publicKey} lang={lang}>{adviceBody}</PersonalMatches> : adviceBody}
        </Panel>
      </div>

      {(!report.complete || trxPartial) && (
        <div className="mt-6">
          <Notice kind="warn" title={summary.partial ?? r.partialTrx}>
            {summary.partial && unchecked.length > 0 && (
              <ul className="list-disc space-y-1 pl-5">
                {unchecked.map((s) => <li key={s.id}>{s.label}: {s.note}</li>)}
              </ul>
            )}
            {summary.partial && trxPartial && <p className="mt-1">{r.partialTrx}</p>}
            <p className="mt-1">{partialAdvice(report, lang)} <a href="#report-sources" className="link">{r.sourcesCoverageTitle}</a></p>
          </Notice>
        </div>
      )}

      <ReportSection id="findings" title={r.findingsTitle}>
        {risks.length ? <FlagList flags={risks} report={report} lang={lang} /> : <p className="text-ink-soft">{r.noFindingsChecked}</p>}
        {notes.length > 0 && (
          <div className="mt-8">
            <div className="flex items-center gap-1">
              <h3 className="type-h3">{r.notesTitle}</h3>
              <Hint text={r.notesHint} label={`${r.whatHint}: ${r.notesTitle}`} />
            </div>
            <FlagList flags={notes} report={report} lang={lang} />
          </div>
        )}
      </ReportSection>

      {/* Без верхней линии: у списка находок своя нижняя, две линии подряд читались как пустой раздел. */}
      <section aria-label={r.actions.title} className="mt-8">
        <ReportActions checkId={report.id} address={report.address} level={report.level} verdict={verdict} verdictCode={report.verdict}
          lang={lang} complete={report.complete} url={owner?.url} publicKey={owner?.publicKey} />
      </section>

      {(report.entity || report.watchlist) && (
        <ReportSection id="entity" title={d.entity.title} aside={d.entity.aside}>
          {report.entity ? <EntityCard entity={report.entity} address={report.address} lang={lang} /> : <p className="text-ink-soft">{d.entity.noOwner}</p>}
        </ReportSection>
      )}

      <ReportSection id="facts" title={r.factsTitle}>
        <Facts report={report} lang={lang} historyWindow={summary.historyWindow} />
      </ReportSection>

      <ReportSection id="counterparties" title={r.counterpartiesTitle} aside={r.counterpartiesAside}>
        <Counterparties report={report} lang={lang} empty={summary.noCounterparties} />
      </ReportSection>

      {(report.counterparties.length > 0 || report.entity || report.facts.indexedHistory) && (
        <ReportSection id="graph" title={d.graph.title} aside={d.graph.aside}>
          <RelationGraph key={report.id} graph={buildGraph(report)} checkId={report.id} lang={lang}
            monitorAccess={process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY ? { url: process.env.SUPABASE_URL, publicKey: process.env.SUPABASE_PUBLISHABLE_KEY } : undefined}
            pngSource={{ title: `${chainLabel(report.chain)} · ${report.address}`, filename: `wallet-graph-check-${report.id}.png`,
              details: r.checkedLine(fmtDateTime(report.generatedAt, lang), report.id) }} />
        </ReportSection>
      )}

      <Evidence report={report} lang={lang} keyTransactions={summary.keyTransactions} />

      <section id="report-sources" aria-labelledby="sources-title" className="mt-10 scroll-mt-20 border-t border-rule pt-6">
        <Disclosure summary={<h2 id="sources-title" className="type-h2">{r.sourcesCoverageTitle}</h2>} defaultOpen={!report.complete || trxPartial}>
          <div className="pt-2">
            <DataTable caption={r.sourcesTitle} rows={summary.sources} rowKey={(s) => s.id} empty={null}
              columns={[
                { key: "source", header: r.sourcesTable.source, primary: true, render: (s) => s.label },
                // One element in the cell: on the phone card a cell is a flex row, and loose parts would split into columns.
                { key: "state", header: r.sourcesTable.state, render: (s) => <span className="text-left"><Badge tone={SOURCE_TONE[s.status]}>{s.state}</Badge>{" · "}{s.note}</span> },
              ]} />
            {noServiceMatches && <p className="mt-3 text-ink-soft">{r.serviceLabelsNone}</p>}
            <h3 className="type-h3 mt-8">{r.coverageTitle}</h3>
            <div className="mt-2 max-w-[70ch] space-y-2 text-ink-soft">
              <p>{summary.network} · {r.methodologyVersion} · {summary.methodology}</p>
              {summary.snapshotId && <p className="wrap-anywhere">{r.snapshotId} · {summary.snapshotId}</p>}
              <p>{summary.coverageStatus}</p>
              <p>{summary.historyWindow}</p>
              {summary.limitedHistory && <p>{summary.limitedHistory}</p>}
              {r.coverageNotes.map((note) => <p key={note}>{note}</p>)}
            </div>
          </div>
        </Disclosure>
      </section>

    </>
  );
}

function ReportSection({ id, title, aside, children }: { id: string; title: string; aside?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} className="mt-10 border-t border-rule pt-8">
      <h2 id={`${id}-title`} className="type-h2">{title}</h2>
      {aside && <p className="mt-2 max-w-[70ch] text-ink-soft">{aside}</p>}
      <div className="mt-6 min-w-0">{children}</div>
    </section>
  );
}

function FlagList({ flags, report, lang }: { flags: RiskFlag[]; report: RiskReport; lang: Lang }) {
  const d = getDict(lang);
  return (
    <ul className="divide-y divide-rule border-y border-rule">
      {flags.map((f) => {
        const t = flagText(f, lang, report.chain);
        const evidence = riskEvidenceItems(f, report, lang);
        return (
          <li key={f.code} className="flex gap-3 py-4">
            <span aria-hidden className={`mt-2 size-2.5 shrink-0 rounded-full ${SEVERITY[f.severity].dot}`} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{t.title}</p>
              {t.detail && <p className="mt-1 max-w-[70ch] text-ink-soft">{t.detail}</p>}
              <p className="mt-2 flex flex-wrap gap-2">
                <Badge tone={SEVERITY[f.severity].tone}>{d.severity[f.severity]}</Badge>
                <Badge>{d.sourceLabel[f.source]}</Badge>
              </p>
              {evidence.length > 0 && (
                <div className="mt-1">
                  <Disclosure summary={d.report.evidence} count={evidence.length}>
                    <ul className="space-y-1 pl-6 text-sm">
                      {evidence.map(({ label, href: url }, index) => (
                        <li key={index} className="break-all">
                          {url ? <a href={url} target="_blank" rel="noreferrer" className="link inline-flex min-h-11 items-center">{label}</a> : label}
                        </li>
                      ))}
                    </ul>
                  </Disclosure>
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Facts({ report, lang, historyWindow }: { report: RiskReport; lang: Lang; historyWindow: string }) {
  const d = getDict(lang);
  const f = d.report.facts;
  const { facts } = report;
  const usdtTotals = usdtTotalsAvailable(report);
  const btcAmount = (n?: number) => n === undefined ? "—" : n.toLocaleString(d.locale, { maximumFractionDigits: 8 });
  const rows: [label: string, value: string, hint?: string][] = report.chain === "bitcoin" ? [
    [f.firstSeen, fmtDate(facts.windowFrom, lang), f.firstSeenHint],
    [f.lastSeen, fmtDate(facts.lastSeen, lang)],
    [f.btcBalance, fmtBalance(facts.btcBalance, "BTC", lang)],
    [f.confirmedTransactions, facts.confirmedTransactions === undefined ? "—" : String(facts.confirmedTransactions)],
    [f.btcIn, btcAmount(facts.btcIn)],
    [f.btcOut, btcAmount(facts.btcOut)],
  ] : [
    [f.activatedAt, fmtDate(facts.activatedAt, lang)],
    [f.firstSeen, fmtDate(facts.windowFrom, lang), f.firstSeenHint],
    [f.lastSeen, fmtDate(facts.lastSeen, lang)],
    [f.usdtBalance, fmtBalance(facts.usdtBalance, "USDT", lang)],
    [f.trxBalance, fmtBalance(facts.trxBalance, "TRX", lang), f.trxHint],
    [f.usdtIn, usdtTotals ? fmtUsdt(facts.usdtIn, lang) : "—", historyWindow],
    [f.usdtOut, usdtTotals ? fmtUsdt(facts.usdtOut, lang) : "—", historyWindow],
  ];
  // Плитки одной строки — одной высоты. Нечётная последняя плитка на двух колонках занимает всю строку.
  // На телефоне подпись 12 px и значение 16 px: дата «28 нояб. 2026 г.» с неразрывными пробелами влезает в плитку.
  return (
    <dl className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
      {rows.map(([label, value, hint], i) => {
        // Нет значения: «нет данных» и причина в подсказке, не голый прочерк.
        const missing = value === "—";
        const help = missing ? [hint, f.noDataHint].filter(Boolean).join(" ") : hint;
        const lone = i === rows.length - 1 && rows.length % 2 === 1;
        return (
          <div key={label} className={`relative flex min-w-0 flex-col justify-between gap-2 rounded-md border border-rule bg-surface p-3 sm:gap-3 sm:p-4${lone ? " max-lg:col-span-2" : ""}`}>
            <dt className={`text-xs text-ink-soft sm:text-sm${help ? " pr-8" : ""}`}>
              {label}
              {help && <span className="absolute right-0 top-0"><Hint text={help} label={`${d.report.whatHint}: ${label}`} /></span>}
            </dt>
            <dd className={missing ? "text-ink-mute" : "text-base font-semibold tabular-nums wrap-anywhere sm:type-h3"}>{missing ? f.noData : value}</dd>
          </div>
        );
      })}
    </dl>
  );
}

function Counterparties({ report, lang, empty }: { report: RiskReport; lang: Lang; empty: string }) {
  const d = getDict(lang);
  const t = d.report.table;
  const btc = report.chain === "bitcoin";
  const asset = btc ? "BTC" : "USDT";
  const amount = (n: number) => n ? `${btc ? n.toLocaleString(d.locale, { maximumFractionDigits: 8 }) : fmtUsdt(n, lang)}\u00a0${asset}` : "—";
  const rows = report.counterparties;
  return (
    <DataTable caption={d.report.counterpartiesTitle} rows={rows} rowKey={(c) => c.address}
      empty={<p className="text-ink-soft">{empty}</p>}
      footnote={rows.length === COUNTERPARTY_CAP ? d.report.counterpartiesNote(COUNTERPARTY_CAP) : undefined}
      columns={[
        { key: "address", header: t.address, primary: true, render: (c) => (
          <span translate="no" className="[&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center">
            <AddressText value={c.address} display="short" href={href(`/report/${c.address}`, lang)} lang={lang} />
          </span>
        ) },
        { key: "label", header: t.label, render: (c) => <CounterpartyLabels counterparty={c} lang={lang} /> },
        { key: "received", header: t.received, align: "right", render: (c) => amount(btc ? c.btcIn ?? 0 : c.inUsdt) },
        { key: "sent", header: t.sent, align: "right", render: (c) => amount(btc ? c.btcOut ?? 0 : c.outUsdt) },
        { key: "count", header: t.txCount, align: "right", render: (c) => c.txCount },
        { key: "last", header: t.last, align: "right", render: (c) => fmtDate(c.lastSeen, lang) },
      ]} />
  );
}

function CounterpartyLabels({ counterparty: c, lang }: { counterparty: Counterparty; lang: Lang }) {
  const d = getDict(lang);
  const ofac = c.flags.includes("OFAC_SDN");
  const frozen = c.flags.includes("USDT_FROZEN");
  const services = c.serviceLabels ?? [];
  if (!ofac && !frozen && !services.length && !c.blacklistStatus) return <>—</>;
  return (
    <span className="flex flex-wrap gap-1">
      {ofac && <Badge tone="danger">{d.report.tag.ofac}</Badge>}
      {frozen && <Badge tone="danger">{d.report.tag.frozen}</Badge>}
      {services.map((label) => <Badge key={label} tone="warn">{label}</Badge>)}
      {c.blacklistStatus && <Badge>{d.blacklistStatus[c.blacklistStatus]}</Badge>}
    </span>
  );
}
