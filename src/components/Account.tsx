"use client";
import { WalletBlockAction } from "./WalletBlockAction";
import { MonitorAlerts } from "./MonitorAlerts";
import { MonitoringCoverage } from "./MonitoringCoverage";
import { PersonalLists } from "./PersonalLists";
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import Link from "next/link";
import { browserStorage } from "@/lib/storage/browser";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { ReportInvestigationLinks } from "@/components/ReportInvestigationLinks";
import { flagText } from "@/lib/i18n/report";
import type { AlertStatus } from "@/lib/monitor/model";
import type { CaseListItem } from "@/lib/cases/model";
import type { Chain, RiskReport } from "@/lib/risk/types";
import { chainLabel } from "@/lib/chains/chain";
import { downloadBlob } from "@/lib/browser/download";
import { ownerFetch } from "@/lib/api/client";
import { AddressText } from "@/components/ui/AddressText";
import { RiskBadge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { Disclosure } from "@/components/ui/Disclosure";
import { EmptyState } from "@/components/ui/EmptyState";
import { Field, Input } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { AccountFactors } from "@/components/SecondFactor";
import { SpaceLine } from "@/core/space/SpaceLine";
import type { Space } from "@/core/space/model";
type Saved = { id: string; address: string; chain: Chain; generated_at: string; digest: string; report: RiskReport };
/** The overview lists only the verdict of each saved report; the opened one comes complete as requestedReport. */
type SavedSummary = Omit<Saved, "report"> & { report: Pick<RiskReport, "verdict" | "level" | "score"> };
type AccountOverviewData = {
  reports: SavedSummary[];
  monitors: Array<{ active: boolean }>;
  cases?: CaseListItem[] | null;
  newAlertCount?: number | null;
  ofac?: { fetched_at: string; last_error: string | null } | null;
  requestedReport?: Saved | null;
  space?: Space | null;
};
export function Account({ url, publicKey, lang, reportId, personal, monitor, alert, alertStatus, next }: { url: string; publicKey: string; lang: Lang; reportId?: string; personal?: string; monitor?: string; alert?: string; alertStatus?: AlertStatus; next?: string }) {
  const ru = lang === "ru";
  const db = browserStorage(url, publicKey);
  const [session, setSession] = useState<Session | null>();
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [message, setMessage] = useState(""); const [busy, setBusy] = useState(false);
  const [overview, setOverview] = useState<{ key: string; result: AccountOverviewData }>();
  const [failedRequest, setFailedRequest] = useState<string>();
  const [revision, setRevision] = useState(0);
  const requestKey = `${session?.user.id ?? ""}:${reportId ?? ""}:${revision}`;
  const token = session?.access_token;
  const data = overview?.key === requestKey ? overview.result : undefined;
  const readError = failedRequest === requestKey;
  useEffect(() => {
    const { data } = db.auth.onAuthStateChange((_event, current) => {
      if (!current) setOverview(undefined);
      setSession(current);
    });
    return () => data.subscription.unsubscribe();
  }, [db]);
  useEffect(() => {
    if (!token) return;
    if (next) { window.location.replace(next); return; }
    const controller = new AbortController();
    const requestUrl = reportId ? `/api/account?report=${encodeURIComponent(reportId)}` : "/api/account";
    ownerFetch(requestUrl, token, { signal: controller.signal }).then(async r => {
      if (!r.ok) throw new Error();
      const overview: AccountOverviewData = await r.json();
      if (!controller.signal.aborted) setOverview({ key: requestKey, result: overview });
    }).catch(() => { if (!controller.signal.aborted) setFailedRequest(requestKey); });
    return () => controller.abort();
  }, [token, reportId, next, requestKey]);
  async function login() {
    setBusy(true); setMessage("");
    const { error } = await db.auth.signInWithPassword({ email, password });
    setPassword(""); setBusy(false);
    setMessage(error ? (ru ? "Вход не выполнен. Проверьте почту и пароль." : "Sign-in failed. Check your email and password.") : "");
  }
  async function pdf(saved: Pick<Saved, "id">) {
    const response = await ownerFetch(`/api/saved-reports/${saved.id}/pdf?lang=${lang}`, session!.access_token);
    if (!response.ok) { setMessage(ru ? "PDF не скачался. Повторите позже." : "The PDF did not download. Try again later."); return; }
    downloadBlob(await response.blob(), `wallet-report-${saved.id}.pdf`);
  }
  const filteredAlerts = Boolean(alert || monitor || alertStatus);
  const selected = reportId && data?.requestedReport?.id === reportId ? data.requestedReport : undefined;
  const snapshotMissing = reportId && data && !selected && !readError;
  const reportTable = (reports: SavedSummary[], caption: string) => <DataTable caption={caption} rows={reports} rowKey={report => report.id}
    empty={null} columns={[
      { key: "address", header: ru ? "Адрес" : "Address", primary: true, render: report => <><AddressText value={report.address} lang={lang} /><span className="block text-sm text-ink-soft">{chainLabel(report.chain)}</span></> },
      { key: "level", header: ru ? "Уровень" : "Level", render: report => report.report.verdict === "insufficient" ? <RiskBadge level="unknown" lang={lang} size="sm" />
        : <span className="inline-flex flex-wrap items-center gap-2"><RiskBadge level={report.report.level} lang={lang} size="sm" /><span className="text-sm tabular-nums">{report.report.score}/100</span></span> },
      { key: "date", header: ru ? "Дата" : "Date", render: report => <span className="whitespace-nowrap text-sm">{fmtDateTime(report.generated_at, lang)}&nbsp;UTC</span> },
      { key: "actions", header: ru ? "Действия" : "Actions", align: "right", render: report => <span className="inline-flex flex-wrap justify-end gap-2">
        <ButtonLink size="sm" href={`${href("/account", lang)}?report=${encodeURIComponent(report.id)}#saved-report`}>{ru ? "Открыть" : "Open"}</ButtonLink>
        <Button size="sm" onClick={() => void pdf(report)}>{ru ? "Скачать PDF" : "Download PDF"}</Button>
      </span> },
    ]} />;
  const today = <PageHeader title={ru ? "Сегодня" : "Today"} purpose={ru ? "Что требует внимания: новые сигналы, адреса под наблюдением, недавние отчёты и кейсы." : "What needs attention: new signals, watched addresses, recent reports and cases."}
    action={<ButtonLink variant="primary" href={href("/analysis/wallet", lang)}>{ru ? "Проверить адрес" : "Check an address"}</ButtonLink>} />;
  if (session === undefined) return <>{today}<p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p></>;
  if (session && next) return <>{today}<p role="status" className="text-ink-soft">{ru ? "Открываем выбранную страницу…" : "Opening the requested page…"}</p></>;
  if (!session) return <div className="mx-auto w-full max-w-md">
    <form className="rounded-md border border-rule bg-surface p-6 sm:p-8" onSubmit={e => { e.preventDefault(); void login(); }}>
      <PageHeader title={ru ? "Вход для владельца" : "Owner sign-in"} purpose={ru ? "Регистрации нет: рабочее место только для владельца." : "There is no registration: the workspace is for the owner only."} />
      <div className="space-y-5">
        {message && <Notice kind="error" live>{message}</Notice>}
        <Field label={ru ? "Почта" : "Email"}>
          <Input required type="email" inputMode="email" autoComplete="email" spellCheck={false} value={email} onChange={e => setEmail(e.target.value)} />
        </Field>
        <Field label={ru ? "Пароль" : "Password"} hint={ru ? "Не короче 8 знаков" : "At least 8 characters"}>
          <Input required minLength={8} type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" fullWidth loading={busy} loadingLabel={ru ? "Входим…" : "Signing in…"}>{ru ? "Войти" : "Sign in"}</Button>
        <p className="text-sm text-ink-soft">{ru ? "Проверить адрес можно без входа — " : "You can check an address without signing in — "}
          <Link href={href("/", lang)} className="link">{ru ? "на главной" : "on the home page"}</Link>.</p>
      </div>
    </form>
  </div>;
  const watched = data?.monitors.filter(monitor => monitor.active).length;
  const tile = "flex min-h-24 flex-col justify-center rounded-md border border-rule bg-surface p-4 transition-colors duration-150 hover:border-ink";
  return <div className="space-y-8">
    {today}
    {message && <Notice kind="warn" live>{message}</Notice>}
    {readError && <Notice kind="error" live title={ru ? "Сводка не загрузилась" : "The overview did not load"}
      action={<Button size="sm" onClick={() => setRevision(value => value + 1)}>{ru ? "Повторить" : "Retry"}</Button>}>
      {ru ? "Сохранённые отчёты и кейсы не изменились. Повторите загрузку." : "Your saved reports and cases are unchanged. Try loading again."}
    </Notice>}
    {!readError && !data && <p role="status" className="text-ink-soft">{ru ? "Загружаем сводку…" : "Loading the overview…"}</p>}
    {snapshotMissing && <Notice kind="warn" live>{ru ? "Сохранённый отчёт не найден." : "Saved report not found."}</Notice>}
    {selected && <section id="saved-report" aria-labelledby="saved-report-title" className="scroll-mt-24 rounded-md border border-rule bg-surface p-5">
      <h2 id="saved-report-title" className="type-h2">{ru ? "Сохранённый отчёт" : "Saved report"} · <span className="whitespace-nowrap">{fmtDateTime(selected.generated_at, lang)}&nbsp;UTC</span></h2>
      <p className="mt-1 text-sm text-ink-soft">{ru ? "Номер отчёта" : "Report ID"} · <code className="break-all">{selected.id}</code></p>
      <div className="mt-4 flex flex-wrap gap-2"><ReportInvestigationLinks lang={lang} source={{ kind: "saved", id: selected.id }} /><WalletBlockAction key={selected.id} token={session.access_token} address={selected.report.address} lang={lang} /></div>
      {selected.report.coverage === "monitoring_ofac_onchain" && <div className="mt-4"><MonitoringCoverage lang={lang} /></div>}
      <ul className="mt-4 space-y-3">{selected.report.flags.map(f => <li key={f.code}><p>{flagText(f, lang, selected.report.chain).title}</p><p className="text-sm text-ink-soft">{flagText(f, lang, selected.report.chain).detail}</p></li>)}</ul>
      {selected.report.personalMatches?.map(m => <div key={m.listId ? m.listId + m.address : m.address} className="mt-3"><p>{m.label} · {m.category}</p><p className="break-all font-mono text-sm" translate="no">{m.address}</p><p className="text-sm text-ink-soft">{m.reason}</p></div>)}
      <p className="mt-5 break-all font-mono text-sm text-ink-soft"><span className="whitespace-nowrap">SHA&#8209;256</span>: {selected.digest}</p>
    </section>}
    {personal && <PersonalLists key={personal} token={session.access_token} lang={lang} entryId={personal} />}
    {filteredAlerts && <MonitorAlerts key={`alerts:${session.user.id}:${monitor ?? ""}:${alert ?? ""}:${alertStatus ?? ""}`} lang={lang} token={session.access_token} monitor={monitor} alert={alert} initialStatus={alertStatus} />}
    <div className="grid gap-3 sm:grid-cols-2">
      <Link id={filteredAlerts ? undefined : "monitoring-alerts"} href={href("/monitoring/alerts", lang)} className={`${tile} scroll-mt-24`}>
        <span className="text-sm text-ink-soft">{ru ? "Новые сигналы" : "New signals"}</span>
        <strong className="type-h2 mt-1 tabular-nums">{data?.newAlertCount ?? "—"}</strong>
      </Link>
      <Link href={href("/radar", lang)} className={tile}>
        <span className="text-sm text-ink-soft">{ru ? "Адреса под наблюдением" : "Watched addresses"}</span>
        <strong className="type-h2 mt-1 tabular-nums">{watched ?? "—"}</strong>
      </Link>
    </div>
    <section aria-labelledby="recent-reports" className="min-w-0 rounded-md border border-rule bg-surface p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="recent-reports" className="type-h2">{ru ? "Недавние отчёты" : "Recent reports"}</h2>
        <Link href={href("/analysis/history", lang)} className="link inline-flex min-h-11 items-center text-sm">{ru ? "Вся история" : "View history"}</Link>
      </div>
      {data?.reports.length === 0 && <EmptyState title={ru ? "Отчётов пока нет" : "No reports yet"}
        text={ru ? "Здесь появятся сохранённые отчёты. Проверьте адрес и нажмите «Сохранить отчёт»." : "Saved reports appear here. Check an address and choose “Save report”."} />}
      {data && reportTable(data.reports.slice(0, 5), ru ? "Недавние отчёты" : "Recent reports")}
      {data && data.reports.length > 5 && <div className="mt-2 border-t border-rule pt-2">
        <Disclosure summary={ru ? "Остальные недавние отчёты" : "Other recent reports"} count={data.reports.length - 5}>
          {reportTable(data.reports.slice(5), ru ? "Остальные недавние отчёты" : "Other recent reports")}
        </Disclosure>
      </div>}
    </section>
    <section aria-labelledby="recent-cases" className="min-w-0 rounded-md border border-rule bg-surface p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="recent-cases" className="type-h2">{ru ? "Недавние кейсы" : "Recent cases"}</h2>
        <Link href={href("/cases", lang)} className="link inline-flex min-h-11 items-center text-sm">{ru ? "Все кейсы" : "All cases"}</Link>
      </div>
      {data?.cases?.length === 0 && <p className="text-ink-soft">{ru ? "Сохраните граф или создайте кейс, чтобы продолжить расследование." : "Save a graph or create a case to resume an investigation."}</p>}
      {data?.cases && data.cases.length > 0 && <ul className="divide-y divide-rule">
        {data.cases.map(item => <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-3">
          <Link href={href(`/cases/${item.id}`, lang)} className="link min-w-0 break-words font-medium">{item.title}</Link>
          <span className="whitespace-nowrap text-sm text-ink-soft">{fmtDateTime(item.updated_at, lang)}&nbsp;UTC</span>
        </li>)}
      </ul>}
    </section>
    <AccountFactors url={url} publicKey={publicKey} lang={lang} />
    {data?.space && <SpaceLine space={data.space} lang={lang} />}
    {data?.ofac && <Disclosure tone="panel" summary={ru ? "Состояние базы OFAC" : "OFAC list status"}>
      <p className="text-sm text-ink-soft">{ru ? "Последнее успешное обновление" : "Last successful refresh"} · {fmtDateTime(data.ofac.fetched_at, lang)}&nbsp;UTC</p>
      {data.ofac.last_error && <div className="mt-3"><Notice kind="warn">{ru ? "При последнем обновлении произошла ошибка. Используется предыдущий список." : "The last refresh failed. The previous list is still in use."}</Notice></div>}
      <div className="mt-3"><MonitoringCoverage lang={lang} /></div>
    </Disclosure>}
  </div>;
}
