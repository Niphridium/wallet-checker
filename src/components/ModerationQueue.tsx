"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { browserStorage } from "@/lib/storage/browser";
import { communityDict } from "@/lib/community/i18n";
import { REJECT_CODES, SEVERITIES, type TxCheck } from "@/lib/community/types";
import { fmtDateTime, fmtUsdt, href, type Lang } from "@/lib/i18n";

type Item = {
  id: string; public_id: string; address: string; status: string; category: string; severity_suggested?: string; title: string; description: string;
  amount_lost_usd?: number; incident_at?: string; scam_urls: string[]; protected_address: boolean; auto_reason?: string; created_at: string;
  community_evidence: { kind: string; tx_hash?: string; url?: string; onchain_status?: string; onchain?: TxCheck }[];
};

const btn = "rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand disabled:opacity-50";

export function ModerationQueue({ url, publicKey, lang }: { url: string; publicKey: string; lang: Lang }) {
  const t = communityDict(lang);
  const ru = lang === "ru";
  const db = browserStorage(url, publicKey);
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [items, setItems] = useState<Item[]>([]);
  const [role, setRole] = useState<string>();
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState<string>();

  const load = useCallback(async (s: Session) => {
    const r = await fetch("/api/community/moderation", { headers: { Authorization: `Bearer ${s.access_token}` } });
    if (r.status === 403) { setMsg(ru ? "Нет прав модератора." : "You are not a moderator."); return; }
    if (!r.ok) { setMsg(ru ? "Очередь недоступна." : "Queue unavailable."); return; }
    const j = await r.json(); setItems(j.queue); setRole(j.role);
  }, [ru]);
  useEffect(() => {
    db.auth.getSession().then(({ data }) => { setSession(data.session); if (data.session) void load(data.session); });
  }, [db, load]);

  async function act(body: Record<string, unknown>) {
    if (!session) return;
    setBusy(String(body.id)); setMsg("");
    const r = await fetch("/api/community/moderation", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) setMsg({ admin_required: ru ? "Нужен админ: адрес сервиса или высокая тяжесть." : "Admin required: service address or high severity.", own_report: ru ? "Нельзя модерировать своё сообщение." : "You cannot moderate your own report.", bad_transition: ru ? "Статус уже изменился." : "Status already changed." }[j.error as string] ?? (ru ? "Ошибка." : "Error."));
    setBusy(undefined);
    await load(session);
  }

  if (session === undefined) return <p className="text-ink-soft">…</p>;
  if (!session) return <Link href={href("/account", lang)} className="underline">{t.form.signInCta}</Link>;

  return (
    <div className="space-y-6">
      {msg && <p role="status" className="rounded-xl border border-warn p-3 text-sm">{msg}</p>}
      {role && <p className="text-sm text-ink-soft">{ru ? "Роль" : "Role"}: {role} · {items.length} {ru ? "в очереди" : "in queue"}</p>}
      {items.length === 0 && role && <p className="text-ink-soft">{ru ? "Очередь пуста." : "Queue is empty."}</p>}
      {items.map((it) => <Card key={it.id} it={it} lang={lang} busy={busy === it.id} act={act} />)}
    </div>
  );
}

function Card({ it, lang, busy, act }: { it: Item; lang: Lang; busy: boolean; act: (b: Record<string, unknown>) => void }) {
  const t = communityDict(lang);
  const ru = lang === "ru";
  const [severity, setSeverity] = useState(it.severity_suggested ?? "medium");
  const [code, setCode] = useState<string>("no_evidence");
  const [note, setNote] = useState("");
  const txs = it.community_evidence.filter((e) => e.kind === "tx");
  const isPublished = it.status === "disputed";

  return (
    <article className="glass rounded-2xl p-5">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full border border-rule px-2.5 py-0.5">{t.status[it.status]}</span>
        <span className="rounded-full border border-rule px-2.5 py-0.5 text-ink-soft">{t.categories[it.category as keyof typeof t.categories]}</span>
        {it.protected_address && <span className="rounded-full bg-warn-tint px-2.5 py-0.5 text-warn">{ru ? "Адрес сервиса/биржи — вероятно ошибка жертвы" : "Service/exchange address — likely victim error"}</span>}
        {it.auto_reason && <span className="rounded-full bg-danger-tint px-2.5 py-0.5 text-danger">{it.auto_reason}</span>}
        <span className="ml-auto text-ink-soft">{it.public_id} · {fmtDateTime(it.created_at, lang)}</span>
      </div>
      <Link href={href(`/report/${it.address}`, lang)} target="_blank" className="mt-3 block font-mono text-[13px] underline decoration-rule underline-offset-4">{it.address}</Link>
      <h3 className="mt-2 font-semibold">{it.title}</h3>
      <p className="mt-1 text-sm whitespace-pre-line text-ink-soft">{it.description}</p>
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-ink-soft">
        {it.severity_suggested && <div>{ru ? "Автор оценил" : "Reporter rated"}: {t.severity[it.severity_suggested as keyof typeof t.severity]}</div>}
        {it.amount_lost_usd != null && <div>{ru ? "Потеря" : "Lost"}: ${it.amount_lost_usd}</div>}
        {it.incident_at && <div>{t.incident}: {it.incident_at}</div>}
      </dl>
      <ul className="mt-3 space-y-1 text-sm">
        {txs.map((e) => (
          <li key={e.tx_hash} className="flex flex-wrap gap-x-3">
            <a href={`https://tronscan.org/#/transaction/${e.tx_hash}`} target="_blank" rel="noreferrer" className="font-mono text-[12px] underline">{e.tx_hash?.slice(0, 10)}…{e.tx_hash?.slice(-6)} ↗</a>
            <span className={e.onchain_status === "ok" ? "text-safe" : "text-warn"}>{t.form.txStatus[e.onchain_status ?? "failed"]}</span>
            {e.onchain?.amount != null && <span className="text-ink-soft">{e.onchain.role === "receiver" ? t.received : t.sent} {e.onchain.token === "USDT" ? fmtUsdt(e.onchain.amount, lang) : `${e.onchain.amount} TRX`}</span>}
          </li>
        ))}
        {it.scam_urls.map((u) => <li key={u} className="break-all text-xs text-ink-soft">{u}</li>)}
      </ul>

      <div className="mt-5 grid gap-3 border-t border-rule pt-4 lg:grid-cols-3">
        <div className="flex flex-wrap items-center gap-2">
          <select value={severity} onChange={(e) => setSeverity(e.target.value)} className="rounded-lg border border-rule bg-paper/60 p-2 text-sm">{SEVERITIES.map((s) => <option key={s} value={s}>{t.severity[s]}</option>)}</select>
          <button disabled={busy} className={`${btn} border-safe/50`} onClick={() => act({ action: "verify", id: it.id, severity, note: note || undefined })}>{isPublished ? (ru ? "Оставить" : "Keep") : (ru ? "Проверено" : "Verify")}</button>
        </div>
        {isPublished ? (
          <button disabled={busy || note.length < 5} className={btn} onClick={() => act({ action: "retract", id: it.id, note })}>{ru ? "Снять (нужна заметка)" : "Retract (note required)"}</button>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <select value={code} onChange={(e) => setCode(e.target.value)} className="rounded-lg border border-rule bg-paper/60 p-2 text-sm">{REJECT_CODES.map((c) => <option key={c} value={c}>{t.reject[c]}</option>)}</select>
            <button disabled={busy} className={`${btn} border-danger/50`} onClick={() => act({ action: "reject", id: it.id, code, note: note || undefined })}>{ru ? "Отклонить" : "Reject"}</button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={ru ? "Заметка / вопрос автору" : "Note / question to reporter"} className="min-w-0 flex-1 rounded-lg border border-rule bg-paper/60 p-2 text-sm" />
          {it.status === "pending_review" && <button disabled={busy || note.length < 5} className={btn} onClick={() => act({ action: "needs_info", id: it.id, note })}>{ru ? "Уточнить" : "Ask"}</button>}
        </div>
      </div>
    </article>
  );
}
