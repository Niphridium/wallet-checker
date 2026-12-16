"use client";
import { WalletBlockAction } from "./WalletBlockAction";
import { MonitorAlerts } from "./MonitorAlerts";
import { MonitoringCoverage } from "./MonitoringCoverage";
import { PersonalLists } from "./PersonalLists";
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import Link from "next/link";
import { browserStorage } from "@/lib/storage/browser";
import { fmtDateTime, getDict, href, type Lang } from "@/lib/i18n";
import { ReportInvestigationLinks } from "@/components/ReportInvestigationLinks";
import { flagText } from "@/lib/i18n/report";
import type { AlertStatus } from "@/lib/monitor/model";
import type { CaseListItem } from "@/lib/cases/model";
import type { Chain, RiskReport } from "@/lib/risk/types";
import { chainLabel } from "@/lib/chains/chain";
import { downloadBlob } from "@/lib/browser/download";
import { ownerFetch } from "@/lib/api/client";
import { ownerCaseDraftKeys } from "@/lib/cases/browser-draft";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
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
    setMessage(error ? (ru ? "Вход не выполнен. Проверь данные и подтверждение почты." : "Sign-in failed. Check your details and email confirmation.") : "");
  }
  /** Unsaved case drafts hold notes and addresses: they do not stay on a shared computer after sign-out. */
  async function signOut() {
    const owner = session!.user.id;
    const drafts = [localStorage, sessionStorage].flatMap(storage => ownerCaseDraftKeys(owner, storage).map(key => [storage, key] as const));
    if (drafts.length && !window.confirm(ru ? "Несохранённые черновики дел на этом устройстве будут удалены. Выйти?" : "Unsaved case drafts on this device will be deleted. Sign out?")) return;
    for (const [storage, key] of drafts) storage.removeItem(key);
    await db.auth.signOut();
  }
  async function pdf(saved: Pick<Saved, "id">) {
    const response = await ownerFetch(`/api/saved-reports/${saved.id}/pdf?lang=${lang}`, session!.access_token);
    if (!response.ok) { setMessage(ru ? "PDF недоступен." : "PDF unavailable."); return; }
    downloadBlob(await response.blob(), `wallet-report-${saved.id}.pdf`);
  }
  const filteredAlerts = Boolean(alert || monitor || alertStatus);
  const selected = reportId && data?.requestedReport?.id === reportId ? data.requestedReport : undefined;
  const snapshotMissing = reportId && data && !selected && !readError;
  const reportRows = (reports: SavedSummary[]) => reports.map(report => <li key={report.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
    <div className="min-w-0">
      <p className="break-all font-mono text-sm">{report.address}</p>
      <p className="text-xs text-ink-soft">{chainLabel(report.chain)} · {fmtDateTime(report.generated_at, lang)} UTC · {report.report.verdict === "insufficient"
        ? (ru ? "Недостаточно данных" : "Insufficient data") : `${getDict(lang).level[report.report.level]} · ${report.report.score}/100`}</p>
    </div>
    <div className="flex gap-2">
      <ButtonLink size="sm" href={`${href("/account", lang)}?report=${encodeURIComponent(report.id)}#saved-report`}>{ru ? "Открыть" : "Open"}</ButtonLink>
      <Button size="sm" onClick={() => void pdf(report)}>PDF</Button>
    </div>
  </li>);
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (session && next) return <p role="status">{ru ? "Открываем выбранную страницу…" : "Opening the requested page…"}</p>;
  return <div className="space-y-8">
    {message && <p role="status" className="rounded-xl border border-warn p-4 text-sm">{message}</p>}
    {!session ? <form className="rounded-md border border-rule bg-surface max-w-md space-y-4 p-6" onSubmit={e => { e.preventDefault(); void login(); }}>
      <p className="text-ink-soft">{ru ? 'Войди, чтобы сохранять отчёты и следить за адресами.' : 'Sign in to save reports and monitor addresses.'}</p>
      <label className="block">Email<Input required type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} className="mt-2 w-full" /></label>
      <label className="block">{ru ? 'Пароль' : 'Password'}<Input required minLength={8} type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} className="mt-2 w-full" /></label>
      <div className="flex flex-wrap gap-3"><Button type="submit" size="sm" disabled={busy}>{ru ? 'Войти' : 'Sign in'}</Button></div>
    </form> : <>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-ink-soft">
        <p className="min-w-0 break-all">{session.user.email}</p><Button size="sm" onClick={() => void signOut()}>{ru ? "Выйти" : "Sign out"}</Button>
      </div>
      {readError && <div className="flex flex-wrap items-center gap-3">
        <p role="status" className="text-warn-text">{ru ? "Не удалось загрузить обзор." : "Could not load the overview."}</p>
        <Button size="sm" onClick={() => setRevision(value => value + 1)}>{ru ? "Повторить" : "Retry"}</Button>
      </div>}
      {!readError && !data && <p role="status" className="text-ink-soft">{ru ? "Загружаем обзор…" : "Loading the overview…"}</p>}
      {snapshotMissing && <p role="status" className="text-warn-text">{ru ? "Сохранённый отчёт не найден." : "Saved report not found."}</p>}
      {selected && <section id="saved-report" className="rounded-md border border-rule bg-surface scroll-mt-24 p-5"><h2 className="font-semibold">{ru?'Снимок отчёта':'Report snapshot'} · {fmtDateTime(selected.generated_at,lang)}</h2>
        <p className="mt-1 text-sm text-ink-soft">{ru ? "Номер отчёта" : "Report ID"} · <code className="break-all">{selected.id}</code></p>
        <div className="mt-4 flex flex-wrap gap-2"><ReportInvestigationLinks lang={lang} source={{ kind: "saved", id: selected.id }} /><WalletBlockAction key={selected.id} token={session.access_token} address={selected.report.address} lang={lang} /></div>
        {selected.report.coverage === "monitoring_ofac_onchain" && <div className="mt-4"><MonitoringCoverage lang={lang} /></div>}<ul className="mt-4 space-y-3">{selected.report.flags.map(f=><li key={f.code}><p>{flagText(f,lang,selected.report.chain).title}</p><p className="text-sm text-ink-soft">{flagText(f,lang,selected.report.chain).detail}</p></li>)}</ul>{selected.report.personalMatches?.map(m=><div key={m.listId ? m.listId + m.address : m.address} className="mt-3"><p>{m.label} · {m.category}</p><p className="break-all font-mono text-xs">{m.address}</p><p className="text-sm text-ink-soft">{m.reason}</p></div>)}<p className="mt-5 break-all font-mono text-xs text-ink-soft">SHA-256: {selected.digest}</p></section>}
      {personal && <PersonalLists key={personal} token={session.access_token} lang={lang} entryId={personal} />}
      {filteredAlerts && <MonitorAlerts key={`alerts:${session.user.id}:${monitor ?? ""}:${alert ?? ""}:${alertStatus ?? ""}`} lang={lang} token={session.access_token} monitor={monitor} alert={alert} initialStatus={alertStatus} />}
      <div className="grid gap-3 sm:grid-cols-3">
        <Link href={href("/analysis/wallet", lang)} className="rounded-md border bg-surface flex min-h-24 flex-col justify-center border-brand/35 p-4 font-semibold text-brand hover:border-brand">{ru ? "Новый анализ" : "New analysis"}</Link>
        <Link href={href("/radar", lang)} className="rounded-md border bg-surface flex min-h-24 flex-col justify-center p-4 hover:border-brand">
          <span className="text-sm text-ink-soft">{ru ? "Кошельки в радаре" : "Wallets on the radar"}</span>
          <strong className="mt-1 text-2xl">{data?.monitors.filter(monitor => monitor.active).length ?? "—"}</strong>
        </Link>
        <Link id={filteredAlerts ? undefined : "monitoring-alerts"} href={href("/monitoring/alerts", lang)} className="rounded-md border bg-surface flex min-h-24 scroll-mt-20 flex-col justify-center p-4 hover:border-brand">
          <span className="text-sm text-ink-soft">{ru ? "Новые алерты" : "New alerts"}</span>
          <strong className="mt-1 text-2xl">{data?.newAlertCount ?? "—"}</strong>
        </Link>
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <section className="rounded-md border border-rule bg-surface min-w-0 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="font-semibold">{ru ? "Недавние отчёты" : "Recent reports"}</h2>
            <Link href={href("/analysis/history", lang)} className="text-sm text-brand underline">{ru ? "Вся история" : "View history"}</Link>
          </div>
          {data?.reports.length === 0 && <p className="mt-4 text-sm text-ink-soft">{ru ? "Сохранённые результаты проверок появятся здесь." : "Your saved check results will appear here."}</p>}
          {data && <ul className="mt-2 divide-y divide-rule">{reportRows(data.reports.slice(0, 5))}</ul>}
          {data && data.reports.length > 5 && <details className="mt-2 border-t border-rule pt-3">
            <summary className="cursor-pointer text-sm text-brand">{ru ? "Показать остальные недавние отчёты" : "Show remaining recent reports"}</summary>
            <ul className="divide-y divide-rule">{reportRows(data.reports.slice(5))}</ul>
          </details>}
        </section>
        <section className="rounded-md border border-rule bg-surface min-w-0 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="font-semibold">{ru ? "Недавние кейсы" : "Recent cases"}</h2>
            <Link href={href("/cases", lang)} className="text-sm text-brand underline">{ru ? "Все кейсы" : "All cases"}</Link>
          </div>
          {data?.cases?.length === 0 && <p className="mt-4 text-sm text-ink-soft">{ru ? "Сохраните граф или создайте кейс, чтобы продолжить расследование." : "Save a graph or create a case to resume an investigation."}</p>}
          {data?.cases && data.cases.length > 0 && <ul className="mt-2 divide-y divide-rule">
            {data.cases.map(item => <li key={item.id} className="py-3">
              <Link href={href(`/cases/${item.id}`, lang)} className="break-words text-sm font-medium text-brand underline">{item.title}</Link>
              <p className="text-xs text-ink-soft">{fmtDateTime(item.updated_at, lang)} UTC</p>
            </li>)}
          </ul>}
        </section>
      </div>
      <AccountFactors url={url} publicKey={publicKey} lang={lang} />
      {!personal && <Link id="personal-lists" href={href("/lists", lang)} className="inline-block scroll-mt-20 text-sm text-brand underline">{ru ? "Личные списки адресов" : "Personal address lists"}</Link>}
      {data?.space && <SpaceLine space={data.space} lang={lang} />}
      {data?.ofac && <details className="rounded-md border border-rule bg-surface p-4 text-sm">
        <summary className="cursor-pointer font-medium">{ru ? "Статус обновления OFAC" : "OFAC refresh status"}</summary>
        <p className="mt-2 text-ink-soft">{ru ? "Последнее успешное обновление" : "Last successful refresh"} · {fmtDateTime(data.ofac.fetched_at, lang)} UTC</p>
        {data.ofac.last_error && <p className="mt-2 text-warn-text">{ru ? "При последнем обновлении произошла ошибка. Используется предыдущий список." : "The last refresh failed. The previous list is still in use."}</p>}
        <div className="mt-3"><MonitoringCoverage lang={lang} /></div>
      </details>}
    </>}
  </div>;
}
