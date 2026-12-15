"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { browserStorage } from "@/lib/storage/browser";
import { communityDict } from "@/lib/community/i18n";
import { CATEGORIES, SEVERITIES, type TxCheck } from "@/lib/community/types";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";

type Mine = { public_id: string; address: string; status: string; title: string; auto_reason?: string; rejection_code?: string; moderator_note?: string; created_at: string };
type Done = { publicId: string; status: string; reason?: string; txs: TxCheck[] };

const field = "mt-1.5 w-full rounded-lg border border-rule bg-paper/60 p-3 text-sm";
const lines = (s: string) => s.split(/\s*\n\s*/).map((x) => x.trim()).filter(Boolean);

export function CommunityReportForm({ url, publicKey, lang, initialAddress }: { url: string; publicKey: string; lang: Lang; initialAddress: string }) {
  const t = communityDict(lang);
  const f = t.form;
  const db = browserStorage(url, publicKey);
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [mine, setMine] = useState<Mine[]>([]);
  const [isMod, setIsMod] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<Done>();
  const [v, setV] = useState({ address: initialAddress, category: "investment_scam", severity: "", title: "", description: "", txs: "", urls: "", incidentAt: "", amount: "", truthful: false });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setV((s) => ({ ...s, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value }));

  useEffect(() => {
    db.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = db.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, [db]);
  useEffect(() => {
    if (!session) return;
    fetch("/api/community/mine", { headers: { Authorization: `Bearer ${session.access_token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (j) { setMine(j.reports); setIsMod(Boolean(j.role)); } })
      .catch(() => {});
  }, [session, done]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!session) return;
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/community/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          address: v.address.trim(), category: v.category, severitySuggested: v.severity || undefined, title: v.title, description: v.description,
          txHashes: lines(v.txs), scamUrls: lines(v.urls), incidentAt: v.incidentAt, amountLostUsd: v.amount ? Number(v.amount) : undefined, truthful: v.truthful,
        }),
      });
      const j = await res.json();
      if (!res.ok) setError(f.errors[j.error] ?? f.errors.storage);
      else setDone(j);
    } catch { setError(f.errors.storage); }
    finally { setBusy(false); }
  }

  if (session === undefined) return <p className="text-ink-soft">…</p>;
  if (!session) return (
    <div className="glass max-w-xl rounded-2xl p-6">
      <p>{f.signIn}</p>
      <Link href={href("/account", lang)} className="mt-4 inline-block rounded-lg bg-brand px-5 py-3 text-sm font-semibold text-brand-ink">{f.signInCta}</Link>
    </div>
  );

  return (
    <div className="space-y-10">
      {done ? (
        <div className="glass max-w-2xl rounded-2xl p-6" role="status">
          <h2 className="text-lg font-semibold">{done.status === "pending_review" ? f.okTitle : f.autoRejected}</h2>
          {done.status === "pending_review" ? <p className="mt-2 text-ink-soft">{f.ok(done.publicId)}</p> : <p className="mt-2 text-warn">{f.reasons[done.reason ?? ""] ?? done.reason}</p>}
          <ul className="mt-4 space-y-1 text-sm">
            {done.txs.map((x) => (
              <li key={x.txHash} className="flex flex-wrap gap-x-3">
                <span className="font-mono text-[12px]">{x.txHash.slice(0, 10)}…{x.txHash.slice(-6)}</span>
                <span className={x.status === "ok" ? "text-safe" : "text-warn"}>{f.txStatus[x.status]}</span>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => { setDone(undefined); setV((s) => ({ ...s, title: "", description: "", txs: "", urls: "", truthful: false })); }} className="mt-5 rounded-lg border border-rule px-4 py-2.5 text-sm hover:border-brand">
            OK
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="glass max-w-2xl space-y-5 rounded-2xl p-6">
          {error && <p role="alert" className="rounded-xl border border-warn bg-warn-tint p-3 text-sm">{error}</p>}
          <label className="block text-sm">{f.address}<input required value={v.address} onChange={set("address")} pattern="T[1-9A-HJ-NP-Za-km-z]{33}" spellCheck={false} className={`${field} font-mono`} /></label>
          <div className="grid gap-5 sm:grid-cols-2">
            <label className="block text-sm">{f.category}
              <select value={v.category} onChange={set("category")} className={field}>{CATEGORIES.map((c) => <option key={c} value={c}>{t.categories[c]}</option>)}</select>
            </label>
            <label className="block text-sm">{f.severity}
              <select value={v.severity} onChange={set("severity")} className={field}><option value="">{f.severityNone}</option>{SEVERITIES.map((s) => <option key={s} value={s}>{t.severity[s]}</option>)}</select>
            </label>
          </div>
          <label className="block text-sm">{f.headline}<input required minLength={10} maxLength={140} value={v.title} onChange={set("title")} placeholder={f.headlinePh} className={field} /></label>
          <label className="block text-sm">{f.description}<textarea required minLength={80} maxLength={5000} rows={6} value={v.description} onChange={set("description")} placeholder={f.descriptionPh} className={field} />
            <span className="mt-1 block text-xs text-ink-soft tabular-nums">{v.description.trim().length} / 80+</span>
          </label>
          <label className="block text-sm">{f.txs}<textarea required rows={3} value={v.txs} onChange={set("txs")} spellCheck={false} className={`${field} font-mono text-[12px]`} />
            <span className="mt-1 block text-xs text-ink-soft">{f.txsHint}</span>
          </label>
          <label className="block text-sm">{f.urls}<textarea rows={2} value={v.urls} onChange={set("urls")} spellCheck={false} className={field} /></label>
          <div className="grid gap-5 sm:grid-cols-2">
            <label className="block text-sm">{f.incidentAt}<input type="date" value={v.incidentAt} onChange={set("incidentAt")} className={field} /></label>
            <label className="block text-sm">{f.amount}<input type="number" min={0} step="0.01" value={v.amount} onChange={set("amount")} className={field} /></label>
          </div>
          <label className="flex gap-3 text-sm leading-relaxed text-ink-soft"><input type="checkbox" required checked={v.truthful} onChange={set("truthful")} className="mt-1" />{f.truthful}</label>
          <button disabled={busy} className="rounded-lg bg-brand px-5 py-3 text-sm font-semibold text-brand-ink disabled:opacity-60">{busy ? f.sending : f.submit}</button>
        </form>
      )}

      <section>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">{t.mine.title}</h2>
          {isMod && <Link href={href("/community/moderation", lang)} className="text-sm text-brand underline underline-offset-4">{t.mine.moderation}</Link>}
        </div>
        {mine.length === 0 ? <p className="mt-2 text-sm text-ink-soft">{t.mine.empty}</p> : (
          <ul className="mt-3 divide-y divide-rule text-sm">
            {mine.map((m) => (
              <li key={m.public_id} className="flex flex-col gap-0.5 py-3 sm:flex-row sm:justify-between sm:gap-6">
                <span><span className="font-medium">{m.title}</span> <span className="font-mono text-[12px] text-ink-soft">{m.address.slice(0, 6)}…{m.address.slice(-6)}</span></span>
                <span className="text-ink-soft">
                  {t.status[m.status] ?? m.status}
                  {m.rejection_code && ` · ${t.reject[m.rejection_code as keyof typeof t.reject] ?? m.rejection_code}`}
                  {m.status === "needs_info" && m.moderator_note && ` · ${m.moderator_note}`}
                  {" · "}{m.public_id} · {fmtDateTime(m.created_at, lang)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
