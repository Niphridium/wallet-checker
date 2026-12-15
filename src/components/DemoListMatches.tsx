"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { href, type Lang } from "@/lib/i18n";
import { applicationKinds, kindLabels, type EntryKind, type NamedCategory, type NamedList } from "@/lib/lists/named";
import { personalCategoryLabel } from "@/lib/lists/model";
import { requestNamedList, personalListErrorText } from "@/lib/lists/client";

type Screening = {
  matches: { id: string; listId: string; name: string; category: NamedCategory; kind: EntryKind; reason: string }[];
  sample: string[];
  fields: Partial<Record<EntryKind, string>>;
};
type Added = Screening & { added: number; duplicates: number; listId: string };
const field = "mt-1 block w-full min-w-0 rounded-lg border border-rule bg-paper px-3 py-2";
const button = "rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand disabled:opacity-50";

export function DemoListMatches({ application, token, lang }: { application: string; token: string; lang: Lang }) {
  const ru = lang === "ru";
  const [result, setResult] = useState<Screening | null>();
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(false);
  const [receipt, setReceipt] = useState<Added>();
  useEffect(() => {
    const controller = new AbortController();
    void requestNamedList<Screening>(token, { action: "screen", application }, controller.signal)
      .then(data => { if (!controller.signal.aborted) setResult(data); })
      .catch(() => { if (!controller.signal.aborted) setResult(null); });
    return () => controller.abort();
  }, [application, token, revision]);

  return <section className="space-y-3 rounded-lg border border-rule p-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{ru ? "Совпадения в моих списках" : "My list matches"}</h3>
      <button type="button" className="text-brand underline" disabled={result === undefined || editing}
        onClick={() => { setReceipt(undefined); setResult(undefined); setRevision(value => value + 1); }}>{ru ? "Проверить снова" : "Check again"}</button>
    </div>
    {result === undefined ? <p role="status">{ru ? "Проверяем…" : "Checking…"}</p>
      : result === null ? <p role="alert">{ru ? "Списки недоступны." : "Lists unavailable."}</p>
      : <>
        <p className="break-words text-xs text-ink-soft">{result.sample.join(" · ")}</p>
        {!result.matches.length && <p>{ru ? "Совпадений нет." : "No matches."}</p>}
        {result.matches.map(match => <p key={match.id} className={"break-words " + (match.category === "blacklist" ? "text-warn" : "")}>
          <Link className="underline" href={href("/lists?list=" + match.listId, lang)}>{match.name}</Link>
          {" · "}{match.category === "custom" ? (ru ? "Пользовательский" : "Custom") : personalCategoryLabel[match.category][lang]} · {kindLabels[match.kind][lang]}
          {match.reason && " · " + match.reason}
        </p>)}
        {receipt && <p role="status" className="text-brand">
          {ru ? `Добавлено · ${receipt.added}. Уже в списке · ${receipt.duplicates}` : `Added · ${receipt.added}. Already listed · ${receipt.duplicates}`}
          {" · "}<Link className="underline" href={href("/lists?list=" + receipt.listId, lang)}>{ru ? "Открыть список" : "Open list"}</Link>
        </p>}
        {editing ? <BlockApplication token={token} lang={lang} application={application} fields={result.fields}
          cancel={() => setEditing(false)} saved={data => { setReceipt(data); setResult(data); setEditing(false); }} />
          : <button type="button" className={button} onClick={() => { setReceipt(undefined); setEditing(true); }}>
            {ru ? "Добавить в блок-лист" : "Add to blocklist"}
          </button>}
      </>}
  </section>;
}

function BlockApplication({ token, lang, application, fields, cancel, saved }: {
  token: string; lang: Lang; application: string; fields: Screening["fields"]; cancel: () => void; saved: (data: Added) => void;
}) {
  const ru = lang === "ru";
  const [lists, setLists] = useState<NamedList[]>();
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    void requestNamedList<{ lists: NamedList[] }>(token, { action: "summary" }, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      const options = data.lists.filter(list => list.category === "blacklist");
      setLists(options);
      setTarget(options[0]?.id ?? "");
    }).catch(failure => { if (!controller.signal.aborted) setError(personalListErrorText(failure, lang)); });
    return () => controller.abort();
  }, [token, lang]);

  return <form className="space-y-3 border-t border-rule pt-3" onSubmit={async event => {
    event.preventDefault();
    if (busy || !lists || !picked.length) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      saved(await requestNamedList<Added>(token, {
        action: "blockApplication", application, kinds: picked,
        target: target ? { list: target } : { name: form.get("name") },
        reason: form.get("reason"), valid_until: form.get("expiry") || null,
      }));
    } catch (failure) { setError(personalListErrorText(failure, lang)); }
    finally { setBusy(false); }
  }}>
    {lists && <fieldset disabled={busy} className="min-w-0 space-y-3">
      <label className="block">{ru ? "Блок-лист" : "Blocklist"}
        <select className={field} value={target} onChange={event => setTarget(event.target.value)}>
          {lists.map(list => <option key={list.id} value={list.id}>{list.name}</option>)}
          <option value="">{ru ? "+ Новый блок-лист" : "+ New blocklist"}</option>
        </select>
      </label>
      {!target && <label className="block">{ru ? "Название списка" : "List name"}
        <input name="name" className={field} maxLength={80} required />
      </label>}
      <fieldset className="min-w-0 space-y-2">
        <legend className="font-medium">{ru ? "Что добавить" : "What to add"}</legend>
        {applicationKinds.map(kind => <label key={kind} className="flex min-w-0 items-start gap-2">
          <input type="checkbox" className="mt-1" checked={picked.includes(kind)} onChange={event =>
            setPicked(event.target.checked ? [...picked, kind] : picked.filter(item => item !== kind))} />
          <span className="break-all">{kindLabels[kind][lang]} · {kind === "document_number" ? (ru ? "только хеш" : "hash only") : fields[kind]}</span>
        </label>)}
      </fieldset>
      <label className="block">{ru ? "Причина" : "Reason"}<input className={field} name="reason" maxLength={500} /></label>
      <label className="block">{ru ? "Действует по дату включительно (UTC)" : "Valid through (UTC, inclusive)"}
        <input type="date" className={field} name="expiry" min={new Date().toISOString().slice(0, 10)} />
      </label>
    </fieldset>}
    {error && <p role="alert" className="text-warn">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button disabled={busy || !picked.length} className="rounded-lg bg-brand px-4 py-2 font-semibold text-brand-ink disabled:opacity-50">{ru ? "Добавить" : "Add"}</button>
      <button type="button" className={button} disabled={busy} onClick={cancel}>{ru ? "Отмена" : "Cancel"}</button>
    </div>
  </form>;
}
