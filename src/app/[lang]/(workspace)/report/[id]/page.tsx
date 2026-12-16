import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { AddressGroups } from "@/components/AddressGroups";
import { Disclaimer } from "@/components/Disclaimer";
import { EntityCard } from "@/components/EntitySection";
import { RelationGraph } from "@/components/RelationGraph";
import { Hint } from "@/components/Hint";
import { ReportActions } from "@/components/ReportActions";
import { PersonalMatches } from "@/components/PersonalMatches";
import { SaveReport } from "@/components/SaveReport";
import { storageConfigured } from "@/lib/storage/server";
import { isCheckId, readCheckSnapshot, storeCheckSnapshot } from "@/lib/storage/check-snapshots";
import { Evidence } from "@/components/Evidence";
import { RiskScale } from "@/components/RiskScale";
import { validateAddress } from "@/lib/chains/address";
import { fmtBalance, fmtDate, fmtDateTime, fmtUsdt, getDict, href, type Lang } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { addressErrorText, adviceFor, findingsSummary, flagText, reportPresentation, riskEvidenceItems, usdtTotalsAvailable, verdictText } from "@/lib/i18n/report";
import { clientIp, LIMITS, rateLimit } from "@/lib/rate-limit";
import { mayBuildFromLink } from "@/lib/api/cross-site";
import { buildReport } from "@/lib/risk/engine";
import { buildGraph } from "@/lib/risk/graph";
import type { Counterparty, RiskFlag, RiskLevel, RiskReport, Severity } from "@/lib/risk/types";
import { chainLabel } from "@/lib/chains/chain";

// Страница отчёта всегда динамическая (адрес в URL): язык берём из params при запросе,
// а сама проверка стримится внутри <Suspense>.
export const instant = false;
// The report is built here; TronGrid suspension waits are bounded for this limit (src/lib/tron/client.ts).
export const maxDuration = 300;

export async function generateMetadata({ params }: PageProps<"/[lang]/report/[id]">): Promise<Metadata> {
  const lang = await langFrom(params);
  return { title: getDict(lang).report.metaTitle, robots: { index: false } };
}

export default async function ReportPage(props: PageProps<"/[lang]/report/[id]">) {
  const lang = await langFrom(props.params);
  const d = getDict(lang);
  return (
    <main className="relative mx-auto w-full max-w-6xl flex-1 overflow-x-clip px-5 pb-20 sm:px-7">
      <Link href={href("/", lang)} className="mt-6 inline-block text-sm text-ink-soft hover:text-ink">
        {d.report.back}
      </Link>
      <Suspense fallback={<ReportSkeleton lang={lang} />}>
        <ReportContent lang={lang} params={props.params} searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}

/* ------------------------------------------------------------------ */

function ReportSkeleton({ lang }: { lang: Lang }) {
  const d = getDict(lang);
  return (
    <section className="glass mt-6 rounded-3xl p-6 sm:p-8" aria-busy aria-live="polite">
      <p className="text-lg font-medium">{d.report.loadingTitle}</p>
      <p className="mt-1 text-sm text-ink-soft">{d.report.loadingHint}</p>
      <ul className="mt-6 space-y-3">
        {d.report.loadingSteps.map((s, i) => (
          <li key={s} className="flex items-center gap-3 text-sm text-ink-soft">
            <span className="size-2 animate-pulse rounded-full bg-ink-soft" style={{ animationDelay: `${i * 200}ms` }} aria-hidden />
            {s}
          </li>
        ))}
      </ul>
    </section>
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
      <section className="mt-6 max-w-2xl">
        <h1 className="text-2xl font-semibold">{d.report.invalidTitle}</h1>
        <p className="mt-2 text-ink-soft">{addressErrorText(check, lang)}</p>
        <Link href={href("/", lang)} className="mt-6 inline-block rounded-lg bg-brand px-5 py-3 text-sm font-semibold text-brand-ink">
          {d.report.invalidCta}
        </Link>
      </section>
    );
  }

  const requestHeaders = await headers();
  // Another site's image, frame or prefetch of this link must not spend provider credits or store a snapshot.
  if (!mayBuildFromLink(requestHeaders)) {
    return (
      <section className="mt-6 max-w-2xl">
        <a href={href(`/report/${encodeURIComponent(check.address)}`, lang)} className="inline-block rounded-lg bg-brand px-5 py-3 text-sm font-semibold text-brand-ink">
          {d.report.startCheck}
        </a>
      </section>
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
  const r = getDict(lang).report;
  return (
    <section className="mt-6 max-w-2xl">
      <h1 className="text-2xl font-semibold">{missing ? r.snapshotMissing : r.snapshotUnavailable}</h1>
      <Link href={href("/", lang)} className="mt-6 inline-block rounded-lg bg-brand px-5 py-3 text-sm font-semibold text-brand-ink">
        {r.invalidCta}
      </Link>
    </section>
  );
}

/* ------------------------------------------------------------------ */

const TINT: Record<RiskLevel, string> = {
  low: "border-safe/30 bg-safe-tint shadow-[0_0_120px_-40px_var(--safe)]",
  medium: "border-warn/30 bg-warn-tint shadow-[0_0_120px_-40px_var(--warn)]",
  high: "border-danger/30 bg-danger-tint shadow-[0_0_120px_-40px_var(--danger)]",
};
const GLOW: Record<RiskLevel, string> = { low: "bg-safe/25", medium: "bg-warn/25", high: "bg-danger/25" };
const DOT: Record<Severity, string> = { high: "bg-danger", medium: "bg-warn", low: "bg-ink-soft", info: "border border-ink-soft" };
const ADVICE_BORDER: Record<RiskLevel, string> = { low: "border-safe/30", medium: "border-warn/40", high: "border-danger/40" };

function Report({ report, lang }: { report: RiskReport; lang: Lang }) {
  const d = getDict(lang);
  const r = d.report;
  const btc = report.chain === "bitcoin";
  const accountAvailable = storageConfigured();
  const amount = (n?: number) => n === undefined ? "—" : btc ? n.toLocaleString(d.locale, { maximumFractionDigits: 8 }) : fmtUsdt(n, lang);
  const { facts } = report;
  const summary = reportPresentation(report, lang);
  const { risks, notes, historyWindow: windowNote } = summary;
  const advice = adviceFor(report, lang);
  const verdict = verdictText(report, lang);
  const usdtTotals = usdtTotalsAvailable(report);

  return (
    <>
      {summary.partial && (
        <p role="status" className="mt-6 rounded-xl border border-warn/50 bg-warn-tint px-4 py-3 text-sm">
          {summary.partial}
        </p>
      )}

      {/* Вердикт: что нашли, что делать, главные действия */}
      <div className={`glow -top-20 -left-32 h-96 w-96 ${GLOW[report.verdict === "insufficient" ? "medium" : report.level]}`} aria-hidden />
      <section className={`relative mt-6 rounded-3xl border p-6 backdrop-blur-sm sm:p-10 ${TINT[report.verdict === "insufficient" ? "medium" : report.level]}`}>
        <div className="grid gap-8 lg:grid-cols-[1fr_22rem] lg:items-start">
          <div>
            <h1 className="max-w-[24ch] text-[1.75rem] leading-tight font-semibold tracking-[-0.015em] text-balance sm:text-[2.25rem]">{verdict}</h1>
            <p className="mt-3 text-sm text-ink-soft">
              {findingsSummary(report, lang)} · {r.checkedAt(fmtDateTime(report.generatedAt, lang))}
            </p>
          </div>
          {summary.score === null ? <p className="text-warn font-medium">{d.verdict.insufficient}</p> : <RiskScale score={summary.score} level={report.level} lang={lang} />}
        </div>

        {accountAvailable ? <PersonalMatches checkId={report.id} url={process.env.SUPABASE_URL!} publicKey={process.env.SUPABASE_PUBLISHABLE_KEY!} lang={lang}>
        <div className={`mt-7 rounded-2xl border ${ADVICE_BORDER[report.verdict === "insufficient" ? "medium" : report.level]} bg-paper/60 p-5 sm:p-6`}>
          <p className="font-semibold">
            {d.advice.label} {advice.title}
          </p>
          <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-ink-soft">
            {advice.steps.map((step) => (
              <li key={step} className="flex gap-2.5">
                <span className="mt-[9px] h-px w-2.5 shrink-0 bg-ink-soft" aria-hidden />
                {step}
              </li>
            ))}
          </ul>
        </div>
        </PersonalMatches> : (
        <div className={`mt-7 rounded-2xl border ${ADVICE_BORDER[report.verdict === "insufficient" ? "medium" : report.level]} bg-paper/60 p-5 sm:p-6`}>
          <p className="font-semibold">
            {d.advice.label} {advice.title}
          </p>
          <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-ink-soft">
            {advice.steps.map((step) => (
              <li key={step} className="flex gap-2.5">
                <span className="mt-[9px] h-px w-2.5 shrink-0 bg-ink-soft" aria-hidden />
                {step}
              </li>
            ))}
          </ul>
        </div>
        )}

        <section className="mt-5 rounded-xl border border-rule p-4 text-sm" aria-label={r.coverageTitle}>
          <h2 className="font-semibold">{r.coverageTitle}</h2>
          <p className="mt-2 text-ink-soft">{summary.network} · {r.methodologyVersion} · {summary.methodology}</p>
          {summary.snapshotId && <p className="mt-2 break-all text-ink-soft">{r.snapshotId} · {summary.snapshotId}</p>}
          <p className="mt-2 text-ink-soft">{summary.coverageStatus}</p>
          <p className="mt-2 text-ink-soft">{windowNote}</p>
          {summary.limitedHistory && <p className="mt-2 text-ink-soft">{summary.limitedHistory}</p>}
          <a className="mt-2 inline-block text-brand underline" href="#report-sources">{r.sourcesTitle}</a>
          <p className="mt-2 text-ink-soft">{lang === "ru" ? "Время снимка — время сборки отчёта, не каждого ответа источника. Возможен кэш до 5 минут; повторная проверка — не чаще раза в 20 секунд." : "Snapshot time is the report build time, not each upstream response time. Reports may be cached for 5 minutes; recheck has a 20-second minimum interval."}</p>
          <p className="mt-2 text-ink-soft">{lang === "ru" ? "Вывод относится к указанным источникам и охвату, а не ко всей истории и всем контрагентам." : "The result applies to these sources and this scope, not the entire history or every counterparty."}</p>
        </section>

        <div className="mt-6">
          <ReportActions checkId={report.id} address={report.address} level={report.level} verdict={verdict} verdictCode={report.verdict} lang={lang} complete={report.complete} />
          {accountAvailable && <SaveReport address={report.address} checkId={report.id} url={process.env.SUPABASE_URL!} publicKey={process.env.SUPABASE_PUBLISHABLE_KEY!} lang={lang} />}
        </div>

        <div className="mt-7 border-t border-ink/10 pt-5">
          <p className="mb-2 text-xs text-ink-soft">{r.addressHint}</p>
          <AddressGroups address={report.address} copyLabel={r.copy} copiedLabel={r.copied} />
          <a
            href={btc ? `https://blockstream.info/address/${report.address}` : `https://tronscan.org/#/address/${report.address}`}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-block text-sm text-ink-soft underline decoration-rule underline-offset-4 hover:text-ink"
          >
            {btc ? "Blockstream Explorer ↗" : r.tronscan}
          </a>
        </div>
      </section>

      {/* Факты */}
      <section className="mt-10">
        <dl className="glass grid grid-cols-2 gap-x-6 gap-y-5 rounded-2xl p-5 sm:grid-cols-3 sm:p-6 lg:grid-cols-6">
          {!btc && <Fact label={r.facts.activatedAt} value={fmtDate(facts.activatedAt, lang)} hintLabel={r.whatHint} />}
          <Fact label={r.facts.firstSeen} value={fmtDate(facts.windowFrom, lang)} hint={r.facts.firstSeenHint} hintLabel={r.whatHint} />
          <Fact label={r.facts.lastSeen} value={fmtDate(facts.lastSeen, lang)} hintLabel={r.whatHint} />
          {btc ? <>
            <Fact label={lang === "ru" ? "Баланс BTC" : "BTC balance"} value={fmtBalance(facts.btcBalance, "BTC", lang)} hintLabel={r.whatHint} />
            <Fact label={lang === "ru" ? "Подтверждённых транзакций" : "Confirmed transactions"} value={String(facts.confirmedTransactions ?? "—")} hintLabel={r.whatHint} />
            <Fact label={lang === "ru" ? "Получено BTC" : "BTC received"} value={amount(facts.btcIn)} hintLabel={r.whatHint} />
            <Fact label={lang === "ru" ? "Отправлено BTC (с комиссией)" : "BTC sent (including fees)"} value={amount(facts.btcOut)} hintLabel={r.whatHint} />
          </> : <>
          <Fact label={r.facts.usdtBalance} value={fmtBalance(facts.usdtBalance, "USDT", lang)} hintLabel={r.whatHint} />
          <Fact label={r.facts.trxBalance} value={fmtBalance(facts.trxBalance, "TRX", lang)} hint={r.facts.trxHint} hintLabel={r.whatHint} />
          <Fact label={r.facts.usdtIn} value={usdtTotals ? fmtUsdt(facts.usdtIn, lang) : "—"} hint={windowNote} hintLabel={r.whatHint} />
          <Fact label={r.facts.usdtOut} value={usdtTotals ? fmtUsdt(facts.usdtOut, lang) : "—"} hint={windowNote} hintLabel={r.whatHint} />
          </>}
        </dl>
      </section>

      {/* Кто стоит за адресом — только если адрес есть в официальных списках */}
      {(report.entity || report.watchlist) && (
        <Section title={d.entity.title} aside={d.entity.aside}>
          {report.entity ? (
            <EntityCard entity={report.entity} address={report.address} lang={lang} />
          ) : (
            <p className="text-ink-soft">{d.entity.noOwner}</p>
          )}
        </Section>
      )}

      {/* Находки */}
      <Section title={r.findingsTitle}>
        {risks.length === 0 ? <p className="text-ink-soft">{report.complete ? r.noFindings : d.verdict.insufficient}</p> : <FlagList flags={risks} lang={lang} report={report} />}
        {notes.length > 0 && (
          <div className="mt-8">
            <h3 className="mb-3 text-sm font-medium text-ink-soft">
              <Hint text={r.notesHint} label={r.whatHint}>
                {r.notesTitle}
              </Hint>
            </h3>
            <FlagList flags={notes} lang={lang} report={report} />
          </div>
        )}
      </Section>

      {/* Контрагенты */}
      <Section title={r.counterpartiesTitle} aside={r.counterpartiesAside}>
        {report.counterparties.length === 0 ? <p className="text-ink-soft">{summary.noCounterparties}</p> : <CounterpartyTable rows={report.counterparties} lang={lang} chain={report.chain} />}
      </Section>

      {/* Карта связей */}
      {(report.counterparties.length > 0 || report.entity || report.facts.indexedHistory) && (
        <section className="mt-12 border-t border-rule pt-10">
          <div className="mb-5 flex flex-col gap-1 lg:flex-row lg:items-baseline lg:gap-8">
            <h2 className="text-lg font-semibold tracking-tight lg:w-[16rem] lg:shrink-0">{d.graph.title}</h2>
            <p className="text-sm text-ink-soft">{d.graph.aside}</p>
            <a className="shrink-0 text-sm text-brand underline" href={href(`/report/${report.id}/xlsx`, lang)}>
              {lang === "ru" ? "Excel снимка" : "Snapshot Excel"}
            </a>
          </div>
          <RelationGraph key={report.id} graph={buildGraph(report)} checkId={report.id} lang={lang}
            monitorAccess={process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY ? { url: process.env.SUPABASE_URL, publicKey: process.env.SUPABASE_PUBLISHABLE_KEY } : undefined}
            pngSource={{ title: `${chainLabel(report.chain)} · ${report.address}`, filename: `wallet-graph-check-${report.id}.png`,
              details: `${lang === "ru" ? "Проверено" : "Checked"} ${fmtDateTime(report.generatedAt, lang)} UTC · ${report.id}` }} />
        </section>
      )}

      <Evidence report={report} lang={lang} keyTransactions={summary.keyTransactions} />

      {/* Источники */}
      <Section id="report-sources" title={r.sourcesTitle}>
        <ul className="divide-y divide-rule">
          {summary.sources.map((s) => (
            <li key={s.id} className="flex flex-col gap-0.5 py-3 first:pt-0 sm:flex-row sm:justify-between sm:gap-6">
              <span className="font-medium">{s.label}</span>
              <span className={s.status === "error" ? "text-danger" : s.status === "unavailable" ? "text-warn" : "text-ink-soft"}>{s.text}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Disclaimer lang={lang} className="mt-14" />
    </>
  );
}

function Section({ id, title, aside, children }: { id?: string; title: string; aside?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 mt-12 grid gap-6 border-t border-rule pt-10 lg:grid-cols-[16rem_1fr]">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {aside && <p className="mt-1 text-sm text-ink-soft">{aside}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function Fact({ label, value, hint, hintLabel }: { label: string; value: string; hint?: string; hintLabel: string }) {
  return (
    <div>
      <dt className="text-xs text-ink-soft">
        {hint ? (
          <Hint text={hint} label={hintLabel}>
            {label}
          </Hint>
        ) : (
          label
        )}
      </dt>
      <dd className="mt-1 text-lg font-medium tabular-nums">{value}</dd>
    </div>
  );
}

function FlagList({ flags, lang, report }: { flags: RiskFlag[]; lang: Lang; report: RiskReport }) {
  const d = getDict(lang);
  return (
    <ul className="divide-y divide-rule">
      {flags.map((f) => {
        const t = flagText(f, lang, report.chain);
        const evidence = riskEvidenceItems(f, report, lang);
        return (
          <li key={f.code} className="flex gap-3.5 py-4 first:pt-0">
            <span className={`mt-[7px] size-2.5 shrink-0 rounded-full ${DOT[f.severity]}`} aria-hidden />
            <div className="min-w-0">
              <p className="font-medium">
                {t.title}
                <span className="ml-2 align-middle text-xs font-normal text-ink-soft">{d.severity[f.severity]} · {d.sourceLabel[f.source]}</span>
              </p>
              {t.detail && <p className="mt-1 max-w-[70ch] text-sm leading-relaxed text-ink-soft">{t.detail}</p>}
              {evidence.length > 0 && (
                <details className="mt-2 text-sm text-ink-soft">
                  <summary className="cursor-pointer">{lang === "ru" ? "Основания" : "Evidence"} ({evidence.length})</summary>
                  <ul className="mt-1 space-y-1 break-all">
                    {evidence.map(({ label, href }, index) => (
                      <li key={index}>{href ? <a href={href} target="_blank" rel="noreferrer" className="text-brand underline">{label}</a> : label}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-6)}`;

function CounterpartyTable({ rows, lang, chain }: { rows: Counterparty[]; lang: Lang; chain: RiskReport["chain"] }) {
  const d = getDict(lang);
  const t = d.report.table;
  const tag = d.report.tag;
  const btc = chain === "bitcoin";
  const u = (n: number) => btc ? n.toLocaleString(d.locale, { maximumFractionDigits: 8 }) : fmtUsdt(n, lang);
  return (
    <>
      {/* телефон: карточки */}
      <ul className="divide-y divide-rule sm:hidden">
        {rows.map((c) => (
          <li key={c.address} className="py-3 first:pt-0">
            <div className="flex items-center justify-between gap-3">
              <Link href={href(`/report/${c.address}`, lang)} className="font-mono text-[13px] underline decoration-rule underline-offset-4">
                {short(c.address)}
              </Link>
              <span className="text-xs text-ink-soft">{fmtDate(c.lastSeen, lang)}</span>
            </div>
            {(c.flags.includes("OFAC_SDN") || c.flags.includes("USDT_FROZEN")) && (
              <div className="mt-1 -ml-2">
                {c.flags.includes("OFAC_SDN") && <Tag>{tag.ofac}</Tag>}
                {c.flags.includes("USDT_FROZEN") && <Tag>{tag.frozen}</Tag>}
              </div>
            )}
            {c.serviceLabels?.length ? <span className="block text-xs text-warn">{c.serviceLabels.join("; ")}</span> : null}
                  {c.blacklistStatus && <span className="block text-xs text-ink-soft">{d.blacklistStatus[c.blacklistStatus]}</span>}
            <p className="mt-1 text-sm text-ink-soft tabular-nums">
              {(btc ? c.btcIn ?? 0 : c.inUsdt) ? `${t.receivedShort} ${u((btc ? c.btcIn ?? 0 : c.inUsdt))}` : ""}
              {(btc ? c.btcIn ?? 0 : c.inUsdt) && (btc ? c.btcOut ?? 0 : c.outUsdt) ? " · " : ""}
              {(btc ? c.btcOut ?? 0 : c.outUsdt) ? `${t.sentShort} ${u((btc ? c.btcOut ?? 0 : c.outUsdt))}` : ""} {btc ? "BTC" : "USDT"} · {c.txCount} {t.txShort}
            </p>
          </li>
        ))}
      </ul>
      {/* планшет и десктоп: таблица */}
      <div className="hidden sm:block">
        <table className="w-full min-w-[34rem] text-sm">
          <thead>
            <tr className="border-b border-rule text-left text-xs text-ink-soft">
              <th className="py-2 pr-4 font-normal">{t.address}</th>
              <th className="py-2 pr-4 text-right font-normal">{btc ? (lang === "ru" ? "Получено BTC" : "Received BTC") : t.received}</th>
              <th className="py-2 pr-4 text-right font-normal">{btc ? (lang === "ru" ? "Отправлено BTC" : "Sent BTC") : t.sent}</th>
              <th className="py-2 pr-4 text-right font-normal">{t.txCount}</th>
              <th className="py-2 text-right font-normal">{t.last}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {rows.map((c) => (
              <tr key={c.address}>
                <td className="py-2.5 pr-4 whitespace-nowrap">
                  <Link href={href(`/report/${c.address}`, lang)} className="font-mono text-[13px] underline decoration-rule underline-offset-4 hover:decoration-ink" title={c.address}>
                    {short(c.address)}
                  </Link>
                  {c.flags.includes("OFAC_SDN") && <Tag>{tag.ofac}</Tag>}
                  {c.flags.includes("USDT_FROZEN") && <Tag>{tag.frozen}</Tag>}
                  {c.serviceLabels?.length ? <span className="block text-xs text-warn">{c.serviceLabels.join("; ")}</span> : null}
                  {c.blacklistStatus && <span className="block text-xs text-ink-soft">{d.blacklistStatus[c.blacklistStatus]}</span>}
                </td>
                <td className="py-2.5 pr-4 text-right tabular-nums">{(btc ? c.btcIn ?? 0 : c.inUsdt) ? u((btc ? c.btcIn ?? 0 : c.inUsdt)) : "—"}</td>
                <td className="py-2.5 pr-4 text-right tabular-nums">{(btc ? c.btcOut ?? 0 : c.outUsdt) ? u((btc ? c.btcOut ?? 0 : c.outUsdt)) : "—"}</td>
                <td className="py-2.5 pr-4 text-right tabular-nums">{c.txCount}</td>
                <td className="py-2.5 text-right whitespace-nowrap text-ink-soft">{fmtDate(c.lastSeen, lang)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Tag({ children }: { children: React.ReactNode }) {
  return <span className="ml-2 rounded px-1.5 py-0.5 text-[11px] font-medium bg-danger-tint text-danger">{children}</span>;
}

function RateLimited({ lang, limit, retryAfter }: { lang: Lang; limit: number; retryAfter: number }) {
  const d = getDict(lang);
  return (
    <section className="mt-6 max-w-2xl">
      <h1 className="text-2xl font-semibold">{d.report.rateLimitTitle}</h1>
      <p className="mt-2 text-ink-soft">{d.report.rateLimitText(limit, retryAfter)}</p>
    </section>
  );
}
