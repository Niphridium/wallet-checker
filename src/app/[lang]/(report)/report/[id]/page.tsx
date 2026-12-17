import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { ArrowLeft, Check, ChevronDown, ChevronRight } from "lucide-react";
import { EntityCard } from "@/components/EntitySection";
import { Evidence } from "@/components/Evidence";
import { Hint } from "@/components/Hint";
import { PersonalMatches } from "@/components/PersonalMatches";
import { RelationGraph } from "@/components/RelationGraph";
import { ReportActions } from "@/components/ReportActions";
import { ReportOwnerActions } from "@/components/ReportOwnerActions";
import { ReportSegments } from "@/components/ReportSegments";
import { RiskScale } from "@/components/RiskScale";
import { AddressText } from "@/components/ui/AddressText";
import { Badge, RiskBadge, SeverityBadge } from "@/components/ui/Badge";
import { ButtonLink, buttonClass } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { mayBuildFromLink } from "@/lib/api/cross-site";
import { validateAddress } from "@/lib/chains/address";
import { chainLabel } from "@/lib/chains/chain";
import { fmtBalance, fmtDate, fmtUsdt, getDict, href, plural, type Lang } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import {
  addressErrorText, adviceFor, compactDate, compactDateTime, counterpartyCaption, findingGrounds, findingsSummary, flagText, partialAdvice,
  reportNumber, reportPresentation, usdtTotalsAvailable, verdictHeadline, windowRange, type FindingGround,
} from "@/lib/i18n/report";
import { buildReport } from "@/lib/risk/engine";
import { buildGraph } from "@/lib/risk/graph";
import type { Counterparty, RiskFlag, RiskReport } from "@/lib/risk/types";
import { isCheckId, readCheckSnapshot, storeCheckSnapshot } from "@/lib/storage/check-snapshots";
import { storageConfigured } from "@/lib/storage/server";
import { reserveGuest, type BudgetRefusal } from "@/shared/budget/budget";

// Страница отчёта всегда динамическая (адрес в URL): язык берём из params при запросе,
// а сама проверка стримится внутри <Suspense>.
export const instant = false;
// The report is built here; TronGrid suspension waits are bounded for this limit (src/lib/tron/client.ts).
export const maxDuration = 300;

// engine.ts and bitcoin-engine.ts keep the 12 largest counterparties; a full table gets a footnote.
const COUNTERPARTY_CAP = 12;
/** The phone lists three counterparties; the rest open under «Показать ещё». */
const PHONE_COUNTERPARTIES = 3;
/** A snapshot link works for 7 days (RETENTION_MS in src/lib/storage/check-snapshots.ts). */
const LINK_DAYS = 7;
const VERDICT_TONE = { low: "bg-safe-tint", medium: "bg-warn-tint", high: "bg-danger-tint", unknown: "bg-unknown-tint" } as const;
const SOURCE_TONE = { checked: "neutral", unavailable: "warn", error: "danger", unknown: "unknown" } as const;
const SEVERITY_ORDER = { high: 0, medium: 1, low: 2, info: 3 } as const;

export async function generateMetadata({ params }: PageProps<"/[lang]/report/[id]">): Promise<Metadata> {
  const lang = await langFrom(params);
  return { title: getDict(lang).report.metaTitle, robots: { index: false } };
}

export default async function ReportPage(props: PageProps<"/[lang]/report/[id]">) {
  const lang = await langFrom(props.params);
  const d = getDict(lang);
  // Phone: the back arrow sits in the report header (layout.tsx), so the link above the report is for wider screens.
  return (
    <div className="mx-auto w-full max-w-site px-4 pb-12 lg:pb-16">
      <Link href={href("/", lang)} className="mt-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-ink max-sm:hidden">
        <ArrowLeft aria-hidden className="size-4.5" />{d.report.back}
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
    <div aria-busy="true" className="mt-2 max-w-180 rounded-window border border-rule bg-surface p-6 shadow-card sm:p-7">
      <h1 className="type-h1">{r.loadingTitle}</h1>
      <p className="mt-2 text-ink-soft">{r.loadingHint}</p>
      <div aria-hidden className="mt-6 space-y-3 motion-safe:animate-pulse">
        <div className="h-6.5 w-32 rounded-full bg-surface-2" />
        <div className="h-9 w-3/4 rounded-field bg-surface-2" />
        <div className="h-2 w-full rounded-full bg-surface-2" />
      </div>
      <ul className="mt-6 space-y-2 text-sm text-ink-soft">
        {r.loadingSteps.map((step) => <li key={step}>{step}</li>)}
      </ul>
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
    const snapshot = await readCheckSnapshot(id).catch(() => undefined);
    if (snapshot) return <Report report={snapshot.report} digest={snapshot.digest} lang={lang} />;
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
  // One unit of the guest pool before the sources run (C-11). A refusal stores nothing; saved reports still open above.
  const refused = await reserveGuest(requestHeaders);
  if (refused === "unavailable") return <ReportUnavailable lang={lang} missing={false} />;
  if (refused) return <RateLimited lang={lang} reason={refused} />;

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

/** The daily limit is used up (C-11): new checks start after 00:00 UTC, so there is nothing to retry today. */
function RateLimited({ lang, reason }: { lang: Lang; reason: Exclude<BudgetRefusal, "unavailable"> }) {
  const r = getDict(lang).report;
  return (
    <>
      <PageHeader title={r.rateLimitTitle} />
      <Notice kind="warn">{r.rateLimitText(reason)}</Notice>
    </>
  );
}

/* ------------------------------------------------------------------ */

/**
 * Left: passport, verdict, numbers, findings, details. Right: «Что делать» and the report actions, sticky.
 * The phone gets the same blocks in one column: under 1024 px the left column dissolves (display: contents) and `order`
 * puts «Что делать» right under the verdict, then findings, «Проверили и не нашли», numbers, details, notes.
 */
function Report({ report, digest, lang }: { report: RiskReport; digest?: string; lang: Lang }) {
  const d = getDict(lang);
  const r = d.report;
  const btc = report.chain === "bitcoin";
  const owner = storageConfigured() ? { url: process.env.SUPABASE_URL!, publicKey: process.env.SUPABASE_PUBLISHABLE_KEY! } : undefined;
  const summary = reportPresentation(report, lang);
  const { risks, notes } = summary;
  const advice = adviceFor(report, lang);
  const headline = verdictHeadline(report, lang);
  const level = report.verdict === "insufficient" ? "unknown" : report.level;
  const trxPartial = report.nativeTrxHistory?.status === "partial";
  const unchecked = summary.sources.filter((s) => s.status !== "checked");
  const notFound = checkedAndNotFound(report, lang);
  const evidence = report.evidence ?? [];
  const transfers = btc ? evidence.length : evidence.filter((tx) => tx.asset === "USDT").length + (report.nativeTrxHistory?.transfers.length ?? 0);
  const window = windowRange(report.facts.windowFrom, report.facts.windowTo, lang);
  const recheck = href(`/report/${report.address}?fresh=1`, lang);
  const explorer = btc ? `https://blockstream.info/address/${report.address}` : `https://tronscan.org/#/address/${report.address}`;
  const checkedAt = r.checkedAt(compactDateTime(Date.parse(report.generatedAt), lang, ", "));
  // The whole ID is under «Источники».
  const reportNo = isCheckId(report.id) ? r.reportNo(reportNumber(report.id)) : undefined;
  const checked = reportNo ? `${checkedAt} · ${reportNo}` : checkedAt;

  const adviceBody = (
    <div className="grid gap-2">
      <h2 className="text-xl leading-tight font-extrabold tracking-tight first-letter:uppercase">{advice.title}</h2>
      {advice.steps.map((step, i) => <p key={step} className={`text-md text-pretty${i ? " text-ink-soft" : ""}`}>{step}</p>)}
    </div>
  );

  return (
    <>
      {owner && (
        <ReportOwnerActions checkId={report.id} address={report.address} chain={report.chain} recheck={recheck} explorer={explorer}
          url={owner.url} publicKey={owner.publicKey} lang={lang} />
      )}
      <div className="mt-2 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,45rem)_minmax(0,22.5rem)] lg:items-start lg:justify-between lg:gap-x-10">
        <div className="contents lg:grid lg:min-w-0 lg:gap-6">
          <section aria-labelledby="report-title" className="grid min-w-0 gap-2 sm:gap-2.5">
            <h1 id="report-title" className="type-kicker"><span className="max-sm:sr-only">{r.kicker} · </span>{summary.network}</h1>
            {/* The address is 18 px on the phone and 24 px wider: AddressText draws it in type-mono. */}
            <div className="[&_.type-mono]:text-lg sm:[&_.type-mono]:text-2xl sm:[&_.type-mono]:leading-snug">
              <AddressText value={report.address} groups copy="icon" lang={lang} />
            </div>
            <p className="text-sm font-semibold max-sm:hidden">{r.addressHint}</p>
            <p className="type-small text-ink-soft">{checkedAt}{reportNo && <span className="max-sm:hidden"> · {reportNo}</span>}</p>
          </section>

          <section aria-labelledby="verdict-title" className={`grid min-w-0 gap-4 rounded-window p-5 shadow-card sm:gap-4.5 sm:p-7 ${VERDICT_TONE[level]}`}>
            <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3.5">
              <div className="grid min-w-0 flex-1 basis-85 justify-items-start gap-3 max-sm:contents">
                <RiskBadge level={level} lang={lang} size="sm" />
                <h2 id="verdict-title" className="text-2xl leading-tight font-extrabold tracking-tight text-balance max-sm:order-last max-sm:w-full sm:text-3xl">
                  {/* Phone: the pill already names the level, the heading names the reason. */}
                  <span className="sm:hidden">{headline.short}</span><span className="max-sm:hidden">{headline.title}</span>
                </h2>
                {headline.rest && <p className="max-w-[60ch] text-pretty max-sm:order-last max-sm:w-full">{headline.rest}</p>}
              </div>
              {summary.score !== null && (
                <p className="flex shrink-0 items-baseline gap-1.5 sm:gap-2">
                  <span className="text-6xl leading-none font-extrabold tracking-tighter tabular-nums sm:text-7xl">{summary.score}</span>
                  <span className="font-bold">{r.outOf}</span>
                </p>
              )}
            </div>
            {summary.score !== null && <RiskScale score={summary.score} lang={lang} onTint />}
            <p className="text-sm font-bold">{findingsSummary(report, lang)}</p>
          </section>

          <div className="flex min-w-0 flex-col gap-6 max-lg:order-last">
            {(!report.complete || trxPartial) && (
              <Notice kind="warn" title={summary.partial ?? r.partialTrx}>
                {summary.partial && unchecked.length > 0 && (
                  <ul className="list-disc space-y-1 pl-5">
                    {unchecked.map((s) => <li key={s.id}>{s.label}: {s.note}</li>)}
                  </ul>
                )}
                {summary.partial && trxPartial && <p className="mt-1">{r.partialTrx}</p>}
                <p className="mt-1">{partialAdvice(report, lang)} <a href="#report-sources" className="link">{r.sourcesCoverageTitle}</a></p>
              </Notice>
            )}

            <Numbers report={report} lang={lang} window={window} />

            <section aria-labelledby="findings-title" className="rounded-card border border-rule bg-surface px-4 pt-4 pb-1 shadow-card max-lg:order-1 max-sm:border-0 max-sm:bg-transparent max-sm:p-0 max-sm:shadow-none sm:px-6 sm:pt-4.5">
              <h2 id="findings-title" className="type-h2">{r.findingsTitle}</h2>
              {risks.length
                ? <FindingList flags={risks} report={report} lang={lang} />
                : <p className="py-4 text-ink-soft">{r.noFindingsChecked}</p>}
            </section>

            {(report.entity || report.watchlist) && (
              <div className="max-lg:order-2">
                <Panel as="section" title={d.entity.title} titleId="entity-title" aside={d.entity.aside}>
                  {report.entity ? <EntityCard entity={report.entity} address={report.address} lang={lang} /> : <p className="text-ink-soft">{d.entity.noOwner}</p>}
                </Panel>
              </div>
            )}

            {(notFound.length > 0 || notes.length > 0) && (
              <div className="max-lg:contents lg:grid lg:grid-cols-2 lg:items-start lg:gap-4">
                {notFound.length > 0 && (
                  <section aria-labelledby="not-found-title" className="max-lg:order-2 lg:rounded-card lg:border lg:border-rule lg:bg-surface lg:px-6 lg:pt-4.5 lg:pb-5.5 lg:shadow-card">
                    <h2 id="not-found-title" className="type-h2">{r.notFoundTitle}</h2>
                    <ul className="mt-2.5 flex flex-wrap gap-2 lg:mt-3.5 lg:grid lg:gap-3">
                      {notFound.map((item) => (
                        <li key={item.key} className="flex items-center gap-1.5 rounded-full bg-ok-bg py-1.5 pr-3 pl-2 text-sm font-bold text-ok lg:items-start lg:gap-3 lg:rounded-none lg:bg-transparent lg:p-0 lg:font-semibold lg:text-ink">
                          <span aria-hidden className="grid shrink-0 place-items-center lg:size-7 lg:rounded-full lg:bg-ok-bg lg:text-ok">
                            <Check className="size-4" />
                          </span>
                          <span className="lg:hidden">{item.short}</span>
                          <span className="pt-1 max-lg:hidden">{item.text}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                {notes.length > 0 && (
                  <>
                    <section aria-labelledby="notes-title" className="rounded-card border border-rule bg-surface px-6 pt-4.5 pb-5.5 shadow-card max-lg:hidden">
                      <h2 id="notes-title" className="type-h2">{r.notesTitle}</h2>
                      <NoteList flags={notes} report={report} lang={lang} />
                    </section>
                    <details className="group rounded-card border border-dashed border-control bg-surface lg:hidden max-lg:order-5">
                      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-2 py-2 pr-2.5 pl-3.5 text-sm font-bold [&::-webkit-details-marker]:hidden">
                        <span className="flex min-w-0 items-center gap-2.5">
                          <ObservationMark />
                          <span>{r.notesTitle} <span className="font-semibold whitespace-nowrap text-ink-soft tabular-nums">({notes.length})</span></span>
                        </span>
                        <ChevronDown aria-hidden className="size-5 shrink-0 text-ink-soft group-open:rotate-180 motion-safe:transition-transform" />
                      </summary>
                      <div className="px-3.5 pb-3.5">
                        <NoteList flags={notes} report={report} lang={lang} />
                      </div>
                    </details>
                  </>
                )}
              </div>
            )}

            <div className="min-w-0 max-lg:order-4">
              <ReportSegments title={r.detailsTitle} segments={[
                {
                  id: "counterparties", label: r.segments.counterparties, count: report.counterparties.length,
                  note: report.counterparties.length && window ? r.amountsIn(window, btc ? "BTC" : "USDT") : undefined,
                  panel: <Counterparties report={report} lang={lang} empty={summary.noCounterparties} />,
                },
                ...(report.counterparties.length > 0 || report.entity || report.facts.indexedHistory ? [{
                  id: "graph", label: r.segments.graph,
                  panel: (
                    <RelationGraph key={report.id} graph={buildGraph(report)} checkId={report.id} lang={lang}
                      monitorAccess={process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY ? { url: process.env.SUPABASE_URL, publicKey: process.env.SUPABASE_PUBLISHABLE_KEY } : undefined}
                      pngSource={{ title: `${chainLabel(report.chain)} · ${report.address}`, filename: `nexus-graph-check-${report.id}.png`, details: checked }} />
                  ),
                }] : []),
                { id: "transfers", label: r.segments.transfers, count: transfers, panel: <Evidence report={report} lang={lang} keyTransactions={summary.keyTransactions} /> },
                { id: "sources", label: r.segments.sources, panel: <Sources report={report} lang={lang} summary={summary} digest={digest} /> },
              ]} />
            </div>

            <p className="type-small text-ink-soft max-lg:order-6 max-sm:hidden">{d.site.disclaimer}</p>
          </div>
        </div>

        <aside aria-label={r.adviceTitle} className="grid min-w-0 content-start gap-4 lg:sticky lg:top-6 lg:rounded-window lg:border lg:border-rule lg:bg-surface lg:p-6 lg:shadow-card">
          <div className="grid gap-1.5">
            <p className="type-kicker">{r.adviceTitle}</p>
            {owner ? <PersonalMatches checkId={report.id} url={owner.url} publicKey={owner.publicKey} lang={lang}>{adviceBody}</PersonalMatches> : adviceBody}
          </div>
          <ReportActions checkId={report.id} address={report.address} chain={report.chain} level={report.level} verdict={headline.title}
            verdictCode={report.verdict} lang={lang} complete={report.complete} recheck={recheck} explorer={explorer}
            expires={compactDate(Date.parse(report.generatedAt) + LINK_DAYS * 86_400_000, lang)} url={owner?.url} publicKey={owner?.publicKey} />
        </aside>
      </div>
    </>
  );
}

/** «Проверили и не нашли»: only checks that ran and found nothing about the address itself; the phone's pills say it shorter. */
function checkedAndNotFound(report: RiskReport, lang: Lang): { key: string; text: string; short: string }[] {
  const r = getDict(lang).report;
  const source = (id: string) => report.sources.find((s) => s.id === id);
  const flagged = (code: RiskFlag["code"]) => report.flags.some((f) => f.code === code);
  const tether = source("tether_blacklist");
  const found = {
    ofac: source("ofac_sdn")?.status === "checked" && !flagged("OFAC_SDN_MATCH"),
    frozen: tether?.status === "checked" && (tether.note.kind !== "blacklist_coverage" || tether.note.addressChecked) && !flagged("USDT_FROZEN"),
    services: source("services")?.status === "checked" && !report.flags.some((f) => f.source === "services"),
  };
  return (["ofac", "frozen", "services"] as const).filter((key) => found[key])
    .map((key) => ({ key, text: r.notFound[key], short: r.notFoundShort[key] }));
}

/** Four tiles for the transfer window; a tile without data is not shown. */
function Numbers({ report, lang, window }: { report: RiskReport; lang: Lang; window?: string }) {
  const r = getDict(lang).report;
  const n = r.numbers;
  const { facts } = report;
  const btc = report.chain === "bitcoin";
  const asset = btc ? "BTC" : "USDT";
  const evidence = report.evidence ?? [];
  const history = facts.historyStatus !== "error" && facts.transfersAnalyzed > 0 && (btc || usdtTotalsAvailable(report));
  // Transfer counts only when every analysed transfer is in the snapshot.
  const counted = evidence.length === facts.transfersAnalyzed;
  const count = (direction: "incoming" | "outgoing") => {
    const total = evidence.filter((tx) => tx.direction === direction).length;
    return counted ? `${total} ${plural(total, n.transfers, lang)}` : undefined;
  };
  const amount = (value: number | undefined) => value === undefined ? undefined : btc ? fmtBalance(value, "BTC", lang) : fmtUsdt(value, lang);
  const balance = btc ? facts.btcBalance : facts.usdtBalance;
  // The address's first transfer ever: TRON activation; Bitcoin keeps firstSeen only when the whole history was read.
  const first = facts.activatedAt ?? (btc ? facts.firstSeen : undefined);
  const tiles: { label: string; value?: string; unit?: string; caption?: string }[] = [
    { label: n.received, value: history ? amount(btc ? facts.btcIn : facts.usdtIn) : undefined, unit: asset, caption: count("incoming") },
    { label: n.sent, value: history ? amount(btc ? facts.btcOut : facts.usdtOut) : undefined, unit: asset, caption: count("outgoing") },
    { label: n.balance, value: balance === undefined ? undefined : fmtBalance(balance, asset, lang), unit: asset },
    { label: n.first, value: first ? compactDate(first, lang) : undefined, caption: facts.lastSeen ? n.last(compactDate(facts.lastSeen, lang)) : undefined },
  ].filter((tile) => tile.value !== undefined && tile.value !== "—");
  if (!tiles.length) return null;
  return (
    <section aria-labelledby="numbers-title" className="grid gap-2.5 max-lg:order-3 sm:gap-3">
      <div className="flex items-center gap-1">
        <h2 id="numbers-title" className="type-kicker">{window ? r.numbersTitle(window) : r.factsTitle}</h2>
        <span className="-my-3"><Hint text={r.numbersHint} label={`${r.whatHint}: ${window ? r.numbersTitle(window) : r.factsTitle}`} /></span>
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <div key={tile.label} className="grid min-w-0 content-start gap-1 rounded-card border border-rule bg-surface px-4 py-3.5 shadow-card sm:gap-1.5 sm:px-4.5 sm:py-4">
            <dt className="text-sm font-semibold text-ink-soft">{tile.label}</dt>
            <dd className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
              <span className="text-xl leading-tight font-extrabold tracking-tight tabular-nums wrap-anywhere sm:text-2xl">{tile.value}</span>
              {tile.unit && <span className="text-xs font-bold">{tile.unit}</span>}
            </dd>
            {tile.caption && <dd className="text-sm text-ink-soft tabular-nums max-lg:hidden">{tile.caption}</dd>}
          </div>
        ))}
      </dl>
    </section>
  );
}

/** «Что нашли»: a row per factor; a row with grounds opens «Основания» with the transfers, dates and short hashes. */
function FindingList({ flags, report, lang }: { flags: RiskFlag[]; report: RiskReport; lang: Lang }) {
  const r = getDict(lang).report;
  const sorted = [...flags].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  return (
    <ul className="max-sm:mt-2.5 max-sm:grid max-sm:gap-2 sm:divide-y sm:divide-rule">
      {sorted.map((flag) => {
        const text = flagText(flag, lang, report.chain);
        const grounds = findingGrounds(flag, report, lang);
        // Phone: the pill and the arrow stand beside the title, the detail runs under both. Wider: the detail sits under the title.
        const row = (
          <>
            <span className="col-start-1 text-md font-bold text-pretty">{text.title}</span>
            <span className={`col-start-2 row-start-1 flex items-center gap-1 max-sm:-my-2.5 sm:gap-3${text.detail ? " sm:row-span-2" : ""}`}>
              <SeverityBadge severity={flag.severity} lang={lang} />
              {grounds.length > 0 && (
                <span className="flex min-h-11 min-w-8 items-center justify-center gap-1 text-sm font-bold">
                  <span className="max-sm:sr-only">{r.evidence}</span>
                  <ChevronDown aria-hidden className="size-4.5 group-open:rotate-180 motion-safe:transition-transform" />
                </span>
              )}
            </span>
            {text.detail && <span className="col-span-2 text-sm text-ink-soft text-pretty tabular-nums sm:col-span-1">{text.detail}</span>}
          </>
        );
        const box = "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 py-4 sm:items-center max-sm:rounded-card max-sm:border max-sm:border-rule max-sm:bg-surface max-sm:py-3.5 max-sm:pr-2.5 max-sm:pl-4 max-sm:shadow-card";
        return (
          <li key={flag.code}>
            {grounds.length ? (
              <details className="group">
                <summary className={`${box} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>{row}</summary>
                <GroundList rows={grounds} label={`${r.evidence}: ${text.title}`} />
              </details>
            ) : <div className={box}>{row}</div>}
          </li>
        );
      })}
    </ul>
  );
}

function GroundList({ rows, label }: { rows: FindingGround[]; label: string }) {
  return (
    <ul aria-label={label} className="mb-4 grid gap-1 rounded-md bg-surface-2 px-4 py-2.5 text-sm max-sm:mt-2">
      {rows.map((row) => (
        <li key={row.key} className="flex flex-wrap items-center gap-x-3 tabular-nums">
          {/* A transfer shows its short hash as the link; another record with a link is the link itself. */}
          {row.href && !row.hash ? (
            <a href={row.href} target="_blank" rel="noreferrer" className="link min-w-0 py-3 wrap-anywhere">
              {row.text}<span aria-hidden>&nbsp;↗</span>
            </a>
          ) : <span className="min-w-0 wrap-anywhere">{row.text}</span>}
          {row.href && row.hash && (
            <a href={row.href} target="_blank" rel="noreferrer" translate="no" title={row.hash} className="link type-meta inline-flex min-h-11 items-center wrap-anywhere">
              {`${row.hash.slice(0, 6)}…${row.hash.slice(-4)}`}<span aria-hidden>&nbsp;↗</span>
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

function ObservationMark() {
  return (
    <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-surface text-unknown-text shadow-[inset_0_0_0_1px_var(--line-strong)]">
      <span className="size-2.5 rounded-full border-[1.5px] border-current" />
    </span>
  );
}

/** «Наблюдения — на балл не влияют»: a line with an empty circle each; the detail and the grounds open under it. */
function NoteList({ flags, report, lang }: { flags: RiskFlag[]; report: RiskReport; lang: Lang }) {
  const d = getDict(lang);
  return (
    <ul className="mt-2.5 grid gap-1">
      {flags.map((flag) => {
        const text = flagText(flag, lang, report.chain);
        const grounds = findingGrounds(flag, report, lang);
        const title = (
          <>
            <ObservationMark />
            <span className="min-w-0 flex-1 pt-1 text-sm font-semibold text-pretty">{text.title} <span className="sr-only">· {d.severity[flag.severity]}</span></span>
          </>
        );
        if (!text.detail && !grounds.length) return <li key={flag.code} className="flex items-start gap-3 py-2">{title}</li>;
        return (
          <li key={flag.code}>
            <details className="group">
              <summary className="flex min-h-11 cursor-pointer list-none items-start gap-3 py-2 [&::-webkit-details-marker]:hidden">
                {title}
                <ChevronDown aria-hidden className="mt-1.5 size-4 shrink-0 text-ink-soft group-open:rotate-180 motion-safe:transition-transform" />
              </summary>
              <div className="grid gap-2 pb-2 pl-10 text-sm">
                {text.detail && <p className="text-ink-soft text-pretty">{text.detail}</p>}
                {grounds.length > 0 && <GroundList rows={grounds} label={`${d.report.evidence}: ${text.title}`} />}
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

/** The mark beside a counterparty's caption: frozen and OFAC as a high-risk pill, a service label as a note pill. */
function CounterpartyMark({ counterparty: c, lang }: { counterparty: Counterparty; lang: Lang }) {
  const d = getDict(lang);
  const m = d.report.mark;
  const frozen = c.flags.includes("USDT_FROZEN");
  const ofac = c.flags.includes("OFAC_SDN");
  const labels = c.serviceLabels ?? [];
  const status = c.blacklistStatus && c.blacklistStatus !== "checked" ? c.blacklistStatus : undefined;
  if (!frozen && !ofac && !labels.length && !status) return null;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {frozen && <DangerMark>{m.frozen}</DangerMark>}
      {ofac && <DangerMark>{m.ofac}</DangerMark>}
      {labels.map((label) => (
        <span key={label} className="type-pill inline-flex h-6.5 items-center gap-1.5 rounded-full border border-dashed border-control bg-surface pr-2.5 pl-2 whitespace-nowrap text-unknown-text">
          <span aria-hidden className="size-2.25 shrink-0 rounded-full border-[1.5px] border-current" />
          {label} · {m.blocklist}
        </span>
      ))}
      {status && <Badge tone="warn">{d.blacklistStatus[status]}</Badge>}
    </span>
  );
}

function DangerMark({ children }: { children: ReactNode }) {
  return (
    <span className="type-pill inline-flex h-6.5 items-center gap-1.5 rounded-full bg-danger pr-2.5 pl-2 whitespace-nowrap text-surface">
      <span aria-hidden className="flex h-2.75 items-end gap-0.5">
        <span className="h-1.25 w-0.75 rounded-[1px] bg-current" /><span className="h-2 w-0.75 rounded-[1px] bg-current" /><span className="h-2.75 w-0.75 rounded-[1px] bg-current" />
      </span>
      {children}
    </span>
  );
}

/** Counterparties by volume: a table on a computer, cards on the phone (three, the rest under «Показать ещё»). */
function Counterparties({ report, lang, empty }: { report: RiskReport; lang: Lang; empty: string }) {
  const d = getDict(lang);
  const r = d.report;
  const t = r.table;
  const btc = report.chain === "bitcoin";
  const asset = btc ? "BTC" : "USDT";
  const amount = (n: number) => n ? (btc ? fmtBalance(n, "BTC", lang) : fmtUsdt(n, lang)) : "";
  const received = (c: Counterparty) => btc ? c.btcIn ?? 0 : c.inUsdt;
  const sent = (c: Counterparty) => btc ? c.btcOut ?? 0 : c.outUsdt;
  const rows = report.counterparties;
  // A counterparty without a label is named «Без метки» in the quiet colour.
  const name = (c: Counterparty) => {
    const caption = counterpartyCaption(c, lang);
    return <span className={caption ? "font-bold" : "font-semibold text-ink-soft"}>{caption ?? r.names.none}</span>;
  };
  const footnote = rows.length === COUNTERPARTY_CAP ? r.counterpartiesNote(COUNTERPARTY_CAP) : undefined;
  if (!rows.length) return <p className="rounded-card border border-rule bg-surface p-5 text-ink-soft shadow-card">{empty}</p>;
  const card = (c: Counterparty) => (
    <li key={c.address}>
      <Link href={href(`/report/${c.address}`, lang)} prefetch={false}
        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-card border border-rule bg-surface py-3.5 pr-2.5 pl-4 text-ink shadow-card">
        <span className="grid min-w-0 gap-2">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            {name(c)}
            <CounterpartyMark counterparty={c} lang={lang} />
          </span>
          <span className="text-sm tabular-nums">
            {received(c) >= sent(c) ? r.receivedFrom : r.sentTo}{" "}
            <strong className="font-extrabold whitespace-nowrap">{amount(Math.max(received(c), sent(c)))}&nbsp;{asset}</strong>
          </span>
          <span className="text-sm text-ink-soft tabular-nums">
            {c.txCount} {plural(c.txCount, r.numbers.transfers, lang)} · {r.lastShort} <span className="type-meta">{compactDate(c.lastSeen, lang)}</span>
          </span>
        </span>
        <span className="sr-only"> — {r.checkThis}</span>
        <ChevronRight aria-hidden className="size-5 text-ink-soft" />
      </Link>
    </li>
  );
  return (
    <>
      <div className="rounded-card border border-rule bg-surface px-6 pt-4 pb-2 shadow-card max-lg:hidden [&_td]:align-middle">
        <DataTable caption={r.counterpartiesTitle} rows={rows} rowKey={(c) => c.address} empty={null} footnote={footnote}
          columns={[
            { key: "mark", header: r.markTitle, primary: true, render: (c) => (
              <span className="grid justify-items-start gap-1.5">
                {name(c)}
                <CounterpartyMark counterparty={c} lang={lang} />
              </span>
            ) },
            { key: "address", header: t.address, render: (c) => (
              <Link href={href(`/report/${c.address}`, lang)} prefetch={false} title={r.checkThis} aria-label={`${r.checkThis}: ${c.address}`}
                translate="no" className="link type-meta inline-flex min-h-11 items-center whitespace-nowrap">
                {c.address.slice(0, 6)}…{c.address.slice(-4)}
              </Link>
            ) },
            { key: "received", header: t.received, align: "right", render: (c) => amount(received(c)) },
            { key: "sent", header: t.sent, align: "right", render: (c) => amount(sent(c)) },
            { key: "count", header: t.txCount, align: "right", render: (c) => c.txCount },
            { key: "last", header: t.last, align: "right", render: (c) => <span className="type-meta">{compactDate(c.lastSeen, lang)}</span> },
          ]} />
      </div>
      <div className="grid gap-2 lg:hidden">
        <ul className="grid gap-2">{rows.slice(0, PHONE_COUNTERPARTIES).map(card)}</ul>
        {rows.length > PHONE_COUNTERPARTIES && (
          <details className="group">
            <summary className={`${buttonClass("secondary", "sm")} w-full list-none group-open:hidden [&::-webkit-details-marker]:hidden`}>
              {r.showMore(rows.length - PHONE_COUNTERPARTIES)}
            </summary>
            <ul className="grid gap-2">{rows.slice(PHONE_COUNTERPARTIES).map(card)}</ul>
          </details>
        )}
        {footnote && <p className="type-small text-ink-soft">{footnote}</p>}
      </div>
    </>
  );
}

/** Sources of the check, the coverage behind the verdict, the snapshot checksum and the address's own data. */
function Sources({ report, lang, summary, digest }: {
  report: RiskReport; lang: Lang; summary: ReturnType<typeof reportPresentation>; digest?: string;
}) {
  const d = getDict(lang);
  const r = d.report;
  const f = r.facts;
  const { facts } = report;
  const data = (report.chain === "bitcoin"
    ? [[f.confirmedTransactions, facts.confirmedTransactions === undefined ? "—" : String(facts.confirmedTransactions)]]
    : [[f.activatedAt, fmtDate(facts.activatedAt, lang)], [f.trxBalance, fmtBalance(facts.trxBalance, "TRX", lang)]]
  ).filter(([, value]) => value !== "—");
  return (
    <div className="grid gap-6 rounded-card border border-rule bg-surface p-5 shadow-card sm:px-6">
      <ul aria-label={r.sourcesTitle} className="grid divide-y divide-rule">
        {summary.sources.map((s) => (
          <li key={s.id} className="py-3 first:pt-0 last:pb-0">
            <p className="font-bold">{s.label}</p>
            <p className="mt-1 text-sm text-ink-soft"><Badge tone={SOURCE_TONE[s.status]}>{s.state}</Badge>{" · "}{s.note}</p>
          </li>
        ))}
      </ul>
      <section aria-labelledby="coverage-title">
        <h3 id="coverage-title" className="type-h3">{r.coverageTitle}</h3>
        <div className="mt-2 grid max-w-[70ch] gap-1.5 text-sm text-ink-soft">
          <p>{summary.network} · {r.methodologyVersion} · {summary.methodology}</p>
          {summary.snapshotId && <p className="wrap-anywhere">{r.snapshotId} · {summary.snapshotId}</p>}
          <p>{summary.coverageStatus}</p>
          <p>{summary.historyWindow}</p>
          {summary.limitedHistory && <p>{summary.limitedHistory}</p>}
          {r.coverageNotes.map((note) => <p key={note}>{note}</p>)}
          {digest && <p className="wrap-anywhere">{d.pdf.authHash} <span translate="no" className="type-meta">{digest}</span></p>}
        </div>
      </section>
      {data.length > 0 && (
        <section aria-labelledby="address-data-title">
          <h3 id="address-data-title" className="type-h3">{r.addressData}</h3>
          <dl className="mt-2 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            {data.map(([label, value]) => (
              <div key={label} className="flex flex-wrap justify-between gap-x-3 border-b border-rule pb-2">
                <dt className="text-ink-soft">{label}</dt>
                <dd className="font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}
