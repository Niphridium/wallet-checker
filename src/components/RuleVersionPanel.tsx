"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { href, type Lang } from "@/lib/i18n";
import { sameRules, validRules, type compareRules, type RuleSet, type RuleTrial, type RuleVersion } from "@/lib/risk/decision-rules";
import { ruleRequest } from "@/lib/risk/rule-request";

const field = "rounded-lg border border-rule bg-paper px-3 py-2 text-sm";
const button = field + " hover:border-brand disabled:opacity-50";
function outcome(hit: boolean | null, ru: boolean) {
  if (hit === null) return ru ? "Не хватает данных" : "Insufficient data";
  return hit ? (ru ? "На разбор" : "Review") : (ru ? "Без передачи" : "No referral");
}

export function RuleVersionPanel({ rules, edit, result, saved, lang }: {
  rules: RuleSet; edit: (rules: RuleSet) => void; result?: RuleTrial; saved: { id: string; token: string }; lang: Lang;
}) {
  const ru = lang === "ru";
  const [versions, setVersions] = useState<RuleVersion[]>([]);
  const [reload, setReload] = useState(0);
  const [title, setTitle] = useState("");
  const [active, setActive] = useState("");
  const [other, setOther] = useState("");
  const [email, setEmail] = useState("");
  const [rows, setRows] = useState<ReturnType<typeof compareRules>>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState(false);
  const attempt = useRef({ key: "", id: "" });
  const selected = versions.find(v => v.id === active);
  const synced = selected && sameRules(selected.rules, rules);
  useEffect(() => {
    const controller = new AbortController();
    void ruleRequest<{ versions: RuleVersion[] }>(saved.token, undefined, "", controller.signal).then(data => {
      if (!controller.signal.aborted) { setVersions(data.versions); setLoadError(false); }
    }).catch(() => { if (!controller.signal.aborted) setLoadError(true); });
    return () => controller.abort();
  }, [saved.token, reload]);

  async function act(action: "save" | "compare" | "assign") {
    setBusy(true); setMessage("");
    try {
      if (action === "save") {
        const key = JSON.stringify([title.trim(), rules]);
        if (attempt.current.key !== key) attempt.current = { key, id: crypto.randomUUID() };
        const { version } = await ruleRequest<{ version: RuleVersion }>(saved.token, { action, id: attempt.current.id, title, rules });
        setVersions(old => [version, ...old.filter(v => v.id !== version.id)]);
        setActive(version.id); setRows(undefined); setTitle(""); setMessage(ru ? "Версия сохранена." : "Version saved.");
      } else if (action === "compare") {
        const data = await ruleRequest<{ rows: ReturnType<typeof compareRules> }>(saved.token, { action, before: other, after: active });
        setRows(data.rows);
      } else {
        await ruleRequest(saved.token, { action, version: active, report: saved.id, email: email.trim() || null });
        setMessage(ru ? "Задача во входящих у аналитика." : "Task available in the analyst’s inbox.");
      }
    } catch (e) {
      const code = e instanceof Error ? e.message : "";
      setMessage(code === "assignment" ? (ru ? "Проверьте почту зарегистрированного аналитика и назначение задачи." : "Check the registered analyst’s email and the existing assignment.")
        : code === "conflict" ? (ru ? "Для новой версии выберите другое название." : "Choose a different name for the new version.")
        : (ru ? "Действие не подтверждено. Попробуйте снова." : "Action could not be confirmed. Try again."));
    } finally { setBusy(false); }
  }

  const changed = rows?.filter(row => row.before !== row.after);
  return <fieldset disabled={busy} className="mt-4 space-y-3 border-t border-rule pt-3 text-sm">
    <legend className="font-semibold">{ru ? "Версии и ручной разбор" : "Versions and analyst review"}</legend>
    {loadError && <button type="button" className={button} onClick={() => setReload(n => n + 1)}>{ru ? "Повторить загрузку версий" : "Retry loading versions"}</button>}
    <div className="flex flex-wrap items-end gap-2">
      <label>{ru ? "Название новой версии" : "New version name"}<input className={field + " mt-1 block"} maxLength={80} value={title} onChange={e => setTitle(e.target.value)} /></label>
      <button type="button" className={button} disabled={!title.trim() || !validRules(rules)} onClick={() => void act("save")}>{ru ? "Сохранить версию" : "Save version"}</button>
    </div>
    {!!versions.length && <label className="block">{ru ? "Версия для пробы" : "Version to test"} <select className={field} value={active} onChange={e => {
      const v = versions.find(v => v.id === e.target.value);
      if (v) { setActive(v.id); edit(v.rules); setRows(undefined); setOther(""); setMessage(""); }
    }}><option value="" disabled>{ru ? "Выбрать версию" : "Select a version"}</option>
      {versions.map(v => <option key={v.id} value={v.id}>{v.title}</option>)}</select></label>}
    {selected && !synced && <p>{ru ? "Условия изменились. Сохраните новую версию для передачи и сравнения." : "Rules changed. Save a new version to compare or assign."}</p>}
    {synced && result && result.hit !== false && <form className="space-y-2" onSubmit={e => { e.preventDefault(); void act("assign"); }}>
      <label className="block">{ru ? "Почта аналитика (пусто — назначить себе)" : "Analyst email (leave empty to assign to yourself)"} <input className={field} type="email" value={email} maxLength={254} onChange={e => setEmail(e.target.value)} /></label>
      <button className={button}>{ru ? "Передать на ручной разбор" : "Assign for review"}</button>
    </form>}
    {synced && versions.length > 1 && <div className="space-y-2">
      <label>{ru ? "Сравнить выбранную версию с" : "Compare selected version with"} <select className={field} value={other} onChange={e => { setOther(e.target.value); setRows(undefined); }}>
        <option value="">{ru ? "Выбрать предыдущую" : "Choose baseline"}</option>
        {versions.filter(v => v.id !== active).map(v => <option key={v.id} value={v.id}>{v.title}</option>)}</select></label>{" "}
      <button className={button} disabled={!other || other === active} onClick={() => void act("compare")}>{ru ? "Сравнить на моих отчётах" : "Compare on my reports"}</button>
      {rows && <div role="status"><p>{ru ? "Проверено снимков" : "Snapshots tested"} · {rows.length} · {ru ? "Изменилось решений" : "Decisions changed"} · {changed?.length}</p>
        <p className="mt-1 text-ink-soft">{ru ? "На разбор" : "Flagged for review"} · {versions.find(v => v.id === other)?.title} ({rows.filter(row => row.before === true).length}) → {selected.title} ({rows.filter(row => row.after === true).length})</p>
        <ul className="max-h-56 overflow-y-auto">{changed?.map(row => <li key={row.id}><Link className="break-all text-brand underline" href={href("/risk-reports?report=" + row.id, lang)}>{row.chain === "bitcoin" ? "BTC" : "TRON"} · {row.address}</Link> · {outcome(row.before, ru)} → {outcome(row.after, ru)}</li>)}</ul></div>}
    </div>}
    {message && <p role="status">{message}</p>}
    <Link className="inline-block text-brand underline" href={href("/review/case/inbox#rule-tasks", lang)}>{ru ? "Открыть задачи аналитика" : "Open analyst tasks"}</Link>
  </fieldset>;
}
