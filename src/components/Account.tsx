"use client";
import { PersonalLists } from "./PersonalLists";
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { browserStorage } from "@/lib/storage/browser";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { flagText } from "@/lib/i18n/report";
import type { RiskReport } from "@/lib/risk/types";
type Saved = { id: string; address: string; chain: string; generated_at: string; digest: string; report: RiskReport };
type Monitor = { id: string; address: string; active: boolean; last_checked_at?: string; last_error?: string };
type Event = { id: string; created_at: string; changes: { risk?: { before: string; after: string }; transactions?: string[]; personalLists?: {before:number;after:number} } };
export function Account({ url, publicKey, lang }: { url: string; publicKey: string; lang: Lang }) {
  const ru = lang === "ru";
  const db = browserStorage(url, publicKey);
  const [session, setSession] = useState<Session | null>(null);
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [message, setMessage] = useState(""); const [busy, setBusy] = useState(false);
  const [data, setData] = useState<{ reports: Saved[]; monitors: Monitor[]; events: Event[]; ofac?: {fetched_at:string;last_error:string|null;publishDate:string} }>({ reports: [], monitors: [], events: [] });
  const [selected, setSelected] = useState<Saved>();
  useEffect(() => {
    db.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = db.auth.onAuthStateChange((_event, current) => {
      setSession(current); setData({ reports: [], monitors: [], events: [] }); setSelected(undefined);
    });
    return () => data.subscription.unsubscribe();
  }, [db]);
  useEffect(() => {
    if (!session) return;
    let current = true;
    fetch("/api/account", { headers: { Authorization: `Bearer ${session.access_token}` } }).then(async r => {
      if (!r.ok) throw new Error();
      const json = await r.json(); if (current) setData(json);
    }).catch(() => { if (current) setMessage(ru ? "Не удалось загрузить историю." : "Could not load history."); });
    return () => { current = false; };
  }, [session, ru]);
  async function login(signup: boolean) {
    setBusy(true); setMessage("");
    const { error } = signup
      ? await db.auth.signUp({ email, password, options: { emailRedirectTo: `${window.location.origin}${href('/account',lang)}` } })
      : await db.auth.signInWithPassword({ email, password });
    setPassword(""); setBusy(false);
    setMessage(error ? (ru ? "Вход не выполнен. Проверь данные и подтверждение почты." : "Sign-in failed. Check your details and email confirmation.") : signup ? (ru ? "Подтверди почту по ссылке в письме, затем войди." : "Confirm your email using the link, then sign in.") : "");
  }
  async function pdf(saved: Saved) {
    const response = await fetch(`/api/saved-reports/${saved.id}/pdf?lang=${lang}`, { headers: { Authorization: `Bearer ${session!.access_token}` } });
    if (!response.ok) { setMessage(ru ? "PDF недоступен." : "PDF unavailable."); return; }
    const link = document.createElement("a"); const blob = URL.createObjectURL(await response.blob());
    link.href = blob; link.download = `wallet-report-${saved.id}.pdf`; link.click(); URL.revokeObjectURL(blob);
  }
  async function stop(id: string) {
    const response = await fetch('/api/account', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session!.access_token}` }, body: JSON.stringify({ action: 'stop', monitorId: id }) });
    if (response.ok) setData(d => ({ ...d, monitors: d.monitors.map(m => m.id === id ? { ...m, active: false } : m) }));
    else setMessage(ru ? 'Не удалось остановить мониторинг.' : 'Could not stop monitoring.');
  }
  const button = "rounded-lg border border-rule px-4 py-3 text-sm hover:border-brand disabled:opacity-50";
  return <div className="space-y-8">
    {message && <p role="status" className="rounded-xl border border-warn p-4 text-sm">{message}</p>}
    {!session ? <form className="glass max-w-md space-y-4 rounded-2xl p-6" onSubmit={e => { e.preventDefault(); void login(false); }}>
      <p className="text-ink-soft">{ru ? 'Войди, чтобы сохранять отчёты и следить за адресами.' : 'Sign in to save reports and monitor addresses.'}</p>
      <label className="block">Email<input required type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} className="mt-2 w-full rounded-lg border border-rule p-3" /></label>
      <label className="block">{ru ? 'Пароль' : 'Password'}<input required minLength={8} type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} className="mt-2 w-full rounded-lg border border-rule p-3" /></label>
      <div className="flex flex-wrap gap-3"><button disabled={busy} className={button}>{ru ? 'Войти' : 'Sign in'}</button><button type="button" disabled={busy || !email || password.length < 8} onClick={()=>void login(true)} className={button}>{ru ? 'Создать аккаунт' : 'Create account'}</button></div>
    </form> : <>
      <div className="flex flex-wrap items-center gap-4"><p>{session.user.email}</p><button className={button} onClick={()=>{void db.auth.signOut();setSelected(undefined);}}>{ru ? 'Выйти' : 'Sign out'}</button></div>
      <section className="glass rounded-2xl p-5"><h2 className="text-xl font-semibold">{ru?'Обновление OFAC':'OFAC refresh'}</h2><p className="mt-2 text-sm text-ink-soft">{ru?'Автоматически каждый день. При ошибке сохраняется предыдущий список; после 7 дней без успешного обновления проверка считается неполной.':'Automatically every day. Failed refreshes retain the previous list; after 7 days without a successful refresh, checks are marked incomplete.'}</p><p className="mt-3 text-sm">{data.ofac ? `${ru?'Последнее успешное обновление':'Last successful refresh'}: ${fmtDateTime(data.ofac.fetched_at,lang)}` : (ru?'Первое обновление ещё не выполнено.':'The first refresh has not completed yet.')}</p>{data.ofac?.last_error&&<p className="mt-2 text-sm text-warn">{ru?'Последняя попытка не удалась. Используется предыдущая версия.':'The last attempt failed. The previous version is in use.'}</p>}</section>
      <PersonalLists key={session.user.id} token={session.access_token} lang={lang} />
      <section className="glass rounded-2xl p-5"><h2 className="text-xl font-semibold">{ru ? 'Сохранённые отчёты' : 'Saved reports'}</h2><p className="mt-2 text-sm text-ink-soft">{ru ? 'Снимок сохраняет данные на момент проверки. Его PDF не меняется при новой проверке.' : 'A snapshot preserves the data at check time. Its PDF does not change when you recheck.'}</p>
        {!data.reports.length && <p className="mt-4 text-ink-soft">{ru ? 'Открой проверку адреса и нажми «Сохранить отчёт».' : 'Open an address report and click “Save report”.'}</p>}
        <ul className="mt-4 divide-y divide-rule">{data.reports.map(r=><li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-4"><div className="min-w-0"><p className="break-all font-mono text-sm">{r.address}</p><p className="text-xs text-ink-soft">{r.chain.toUpperCase()} · {fmtDateTime(r.generated_at,lang)} · {r.report.verdict === 'insufficient' ? (ru?'Недостаточно данных':'Insufficient data') : `${r.report.level} ${r.report.score}/100`}</p></div><div className="flex gap-2"><button className={button} onClick={()=>setSelected(r)}>{ru?'Открыть':'Open'}</button><button className={button} onClick={()=>void pdf(r)}>PDF</button></div></li>)}</ul>
      </section>
      {selected && <section className="glass rounded-2xl p-5"><h2 className="font-semibold">{ru?'Снимок отчёта':'Report snapshot'} · {fmtDateTime(selected.generated_at,lang)}</h2><ul className="mt-4 space-y-3">{selected.report.flags.map(f=><li key={f.code}><p>{flagText(f,lang,selected.report.chain).title}</p><p className="text-sm text-ink-soft">{flagText(f,lang,selected.report.chain).detail}</p></li>)}</ul>{selected.report.personalMatches?.map(m=><div key={m.address} className="mt-3"><p>{m.label} · {m.category}</p><p className="break-all font-mono text-xs">{m.address}</p><p className="text-sm text-ink-soft">{m.reason}</p></div>)}<p className="mt-5 break-all font-mono text-xs text-ink-soft">SHA-256: {selected.digest}</p></section>}
      <section className="glass rounded-2xl p-5"><h2 className="text-xl font-semibold">{ru?'Мониторинг':'Monitoring'}</h2><p className="mt-2 text-sm text-ink-soft">{ru?'До 5 адресов. Проверка ежедневно; изменения появляются здесь.':'Up to 5 addresses. Daily checks; changes appear here.'}</p><ul className="mt-4 divide-y divide-rule">{data.monitors.map(m=><li key={m.id} className="flex flex-wrap justify-between gap-3 py-4"><div className="min-w-0"><p className="break-all font-mono text-sm">{m.address}</p><p className="text-xs text-ink-soft">{m.active?(ru?'Активен':'Active'):(ru?'Остановлен':'Stopped')} · {m.last_checked_at?fmtDateTime(m.last_checked_at,lang):'—'}</p>{m.last_error&&<p className="text-sm text-warn">{ru?'Последняя проверка не завершилась. Предыдущий отчёт сохранён.':'Last check failed. The previous report was retained.'}</p>}</div>{m.active&&<button className={button} onClick={()=>void stop(m.id)}>{ru?'Остановить':'Stop'}</button>}</li>)}</ul></section>
      <section className="glass rounded-2xl p-5"><h2 className="text-xl font-semibold">{ru?'Изменения':'Changes'}</h2>{!data.events.length&&<p className="mt-4 text-ink-soft">{ru?'Изменений пока нет.':'No changes yet.'}</p>}<ul className="mt-4 space-y-3">{data.events.map(e=><li key={e.id}><p className="text-sm">{fmtDateTime(e.created_at,lang)}</p>{e.changes.risk&&<p>{ru?'Риск изменился':'Risk changed'}: {e.changes.risk.before} → {e.changes.risk.after}</p>}{e.changes.personalLists&&<p>{ru?'Совпадения с личными списками изменились':'Personal list matches changed'}: {e.changes.personalLists.before} → {e.changes.personalLists.after}</p>}{e.changes.transactions&&<p>{ru?'Новых транзакций':'New transactions'}: {e.changes.transactions.length}</p>}</li>)}</ul></section>
    </>}
  </div>;
}
