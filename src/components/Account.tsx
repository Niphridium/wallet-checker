"use client";
import { WalletBlockAction } from "./WalletBlockAction";
import { MonitoringCoverage } from "./MonitoringCoverage";
import { createContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import Link from "next/link";
import { browserStorage } from "@/lib/storage/browser";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { ReportInvestigationLinks } from "@/components/ReportInvestigationLinks";
import { flagText } from "@/lib/i18n/report";
import type { Chain, RiskReport } from "@/lib/risk/types";
import { chainLabel } from "@/lib/chains/chain";
import { downloadBlob } from "@/lib/browser/download";
import { ownerFetch } from "@/lib/api/client";
import { AddressText } from "@/components/ui/AddressText";
import { RiskBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";

type Saved = { id: string; address: string; chain: Chain; generated_at: string; digest: string; report: RiskReport };

/** The signed-in owner's session for the page inside «Сегодня» (it renders only with one). */
export const OwnerSession = createContext<Session | null>(null);

/**
 * The owner's door: the sign-in for a guest, the page asked for in `next`, one saved report (`?report=`), otherwise its
 * children — «Сегодня» — with the session.
 */
export function Account({ url, publicKey, lang, reportId, next, children }: {
  url: string; publicKey: string; lang: Lang; reportId?: string; next?: string; children: ReactNode;
}) {
  const ru = lang === "ru";
  const db = browserStorage(url, publicKey);
  const [session, setSession] = useState<Session | null>();
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [message, setMessage] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => {
    const { data } = db.auth.onAuthStateChange((_event, current) => setSession(current));
    return () => data.subscription.unsubscribe();
  }, [db]);
  useEffect(() => {
    if (session && next) window.location.replace(next);
  }, [session, next]);
  async function login() {
    setBusy(true); setMessage("");
    const { error } = await db.auth.signInWithPassword({ email, password });
    setPassword(""); setBusy(false);
    setMessage(error ? (ru ? "Вход не выполнен. Проверьте почту и пароль." : "Sign-in failed. Check your email and password.") : "");
  }
  const today = ru ? "Сегодня" : "Today";
  if (session === undefined) return <><PageHeader title={today} /><p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p></>;
  if (session && next) return <><PageHeader title={today} /><p role="status" className="text-ink-soft">{ru ? "Открываем выбранную страницу…" : "Opening the requested page…"}</p></>;
  if (!session) return <div className="mx-auto w-full max-w-md">
    <form className="rounded-card border border-rule bg-surface p-6 shadow-card sm:p-8" onSubmit={e => { e.preventDefault(); void login(); }}>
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
  if (reportId) return <SavedReport key={`${session.user.id}:${reportId}`} id={reportId} session={session} lang={lang} />;
  return <OwnerSession value={session}>{children}</OwnerSession>;
}

/** One saved report (`/account?report=`): the radar's signals and the tasks link here; its PDF is the main action. */
function SavedReport({ id, session, lang }: { id: string; session: Session; lang: Lang }) {
  const ru = lang === "ru";
  const [saved, setSaved] = useState<Saved | null>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("");
  const token = session.access_token;
  useEffect(() => {
    const controller = new AbortController();
    ownerFetch(`/api/account?report=${encodeURIComponent(id)}`, token, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const answer: { requestedReport?: Saved | null } = await response.json();
      if (!controller.signal.aborted) { setSaved(answer.requestedReport?.id === id ? answer.requestedReport : null); setFailed(false); }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [id, token, revision]);
  async function pdf() {
    setMessage("");
    const response = await ownerFetch(`/api/saved-reports/${id}/pdf?lang=${lang}`, token);
    if (!response.ok) { setMessage(ru ? "PDF не скачался. Повторите позже." : "The PDF did not download. Try again later."); return; }
    downloadBlob(await response.blob(), `nexus-report-${id}.pdf`);
  }
  const back = { href: href("/account", lang), label: ru ? "Сегодня" : "Today" };
  const title = ru ? "Сохранённый отчёт" : "Saved report";
  if (failed) return <><PageHeader title={title} back={back} />
    <Notice kind="error" live title={ru ? "Отчёт не загрузился" : "The report did not load"}
      action={<Button size="sm" onClick={() => { setFailed(false); setRevision(value => value + 1); }}>{ru ? "Повторить" : "Retry"}</Button>}>
      {ru ? "Сохранённые отчёты не изменились. Повторите загрузку." : "Your saved reports are unchanged. Try loading again."}
    </Notice></>;
  if (saved === undefined) return <><PageHeader title={title} back={back} /><p role="status" className="text-ink-soft">{ru ? "Загружаем отчёт…" : "Loading the report…"}</p></>;
  if (!saved) return <><PageHeader title={title} back={back} /><Notice kind="warn" live>{ru ? "Сохранённый отчёт не найден." : "Saved report not found."}</Notice></>;
  const report = saved.report;
  return <>
    <PageHeader title={title} back={back} action={<Button variant="primary" onClick={() => void pdf()}>{ru ? "Скачать PDF" : "Download PDF"}</Button>} />
    <div className="space-y-5">
      {message && <Notice kind="warn" live>{message}</Notice>}
      <section id="saved-report" aria-labelledby="saved-report-title" className="scroll-mt-24">
        <Panel>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 id="saved-report-title" className="type-h2"><AddressText value={report.address} lang={lang} /></h2>
              <p className="type-small text-ink-soft">{chainLabel(saved.chain)} · <span className="whitespace-nowrap">{fmtDateTime(saved.generated_at, lang)}&nbsp;UTC</span></p>
            </div>
            {report.verdict === "insufficient" ? <RiskBadge level="unknown" lang={lang} />
              : <span className="inline-flex items-center gap-2"><RiskBadge level={report.level} lang={lang} /><span className="type-h3 tabular-nums">{report.score}/100</span></span>}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2"><ReportInvestigationLinks lang={lang} source={{ kind: "saved", id: saved.id }} />
            <WalletBlockAction token={token} address={report.address} lang={lang} /></div>
          {report.coverage === "monitoring_ofac_onchain" && <div className="mt-4"><MonitoringCoverage lang={lang} /></div>}
          {report.flags.length > 0 && <ul className="mt-4 divide-y divide-rule border-t border-rule">{report.flags.map(f => <li key={f.code} className="py-3">
            <p className="font-bold">{flagText(f, lang, report.chain).title}</p><p className="type-small text-ink-soft">{flagText(f, lang, report.chain).detail}</p></li>)}</ul>}
          {report.personalMatches?.map(m => <div key={m.listId ? m.listId + m.address : m.address} className="mt-3"><p>{m.label} · {m.category}</p>
            <p className="break-all font-mono text-sm" translate="no">{m.address}</p><p className="type-small text-ink-soft">{m.reason}</p></div>)}
          <p className="type-meta mt-5 break-all text-ink-soft">{ru ? "Номер отчёта" : "Report ID"} {saved.id} · <span className="whitespace-nowrap">SHA&#8209;256</span> {saved.digest}</p>
        </Panel>
      </section>
    </div>
  </>;
}
