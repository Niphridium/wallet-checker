"use client";

import { useEffect, useId, useRef, useState } from "react";
import { href, type Lang } from "@/lib/i18n";
import { personalListErrorText, postPersonalList, requestNamedList, PersonalListError } from "@/lib/lists/client";
import { personalCategoryLabel, type PersonalEntry } from "@/lib/lists/model";
import { personalSourceUrl } from "@/lib/entities/model";
import { namedWalletPath, type NamedList } from "@/lib/lists/named";
import { useBrowserSession } from "@/lib/storage/use-session";
import { Button } from "@/components/ui/Button";
import { Input, Select, Field } from "@/components/ui/Field";

type Options = {
  personal: Pick<PersonalEntry, "id" | "category" | "label" | "valid_until"> | null;
  lists: NamedList[];
  memberships: { list_id: string; valid_until: string | null }[];
};
type Props = { showStatus?: boolean; address: string; lang: Lang; token?: string; url?: string; publicKey?: string };

export function WalletBlockAction({ showStatus, token, url, publicKey, address, lang }: Props) {
  const session = useBrowserSession(url, publicKey);
  const access = token ?? session?.access_token;
  return access ? <>
    {showStatus && <LiveWalletStatus key={address + access} address={address} lang={lang} token={access} />}
    <a className="link inline-flex min-h-11 items-center px-2 text-sm" target="_blank" rel="noopener noreferrer"
      href={href("/address-history?" + new URLSearchParams({ address }), lang)}>
      {lang === "ru" ? "Где встречался адрес? ↗" : "Find address mentions ↗"}
    </a>
    <BlockDialog key={address + (session?.user.id ?? "")} address={address} lang={lang} token={access} />
  </> : null;
}

function BlockDialog({ token, address, lang }: Required<Pick<Props, "token" | "address" | "lang">>) {
  const ru = lang === "ru";
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Options>();
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<string>();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void requestNamedList<Options>(token, { action: "walletLists", address }, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setOptions(result);
      setTarget("");
    }).catch(failure => { if (!controller.signal.aborted) setError(personalListErrorText(failure, lang)); });
    return () => controller.abort();
  }, [address, token, open, revision, lang]);

  const today = new Date().toISOString().slice(0, 10);
  const blocklists = options?.lists.filter(list => list.category === "blacklist") ?? [];
  const existing = target ? options?.memberships.find(row => row.list_id === target) : options?.personal;
  const listPath = (id: string) => href(namedWalletPath(id, address), lang);
  const defaultPath = (id: string) => href("/lists?entry=" + id, lang);
  const openLink = (path: string) => <a className="link inline-flex min-h-11 items-center" target="_blank" rel="noopener noreferrer" href={path}>
    {target ? (ru ? "Открыть список ↗" : "Open list ↗") : (ru ? "Открыть запись ↗" : "Open entry ↗")}
  </a>;

  return <>
    <Button size="sm" aria-haspopup="dialog" onClick={() => {
      setSaved(undefined); setOptions(undefined); setError(""); setOpen(true); dialog.current?.showModal();
    }}>{ru ? "В блок-лист" : "Add to blocklist"}</Button>
    <dialog ref={dialog} aria-labelledby={heading} onClose={() => setOpen(false)}
      onCancel={event => { if (busy) event.preventDefault(); }}
      onKeyDown={event => event.stopPropagation()}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(28rem,94vw)] overflow-y-auto overscroll-contain rounded-md border border-rule bg-paper p-5 text-left text-sm text-ink shadow-xl backdrop:bg-black/65">
      <div className="flex items-center justify-between gap-3">
        <h2 id={heading} className="text-lg font-semibold">{ru ? "Добавить в блок-лист" : "Add to blocklist"}</h2>
        <Button size="sm" disabled={busy} aria-label={ru ? "Закрыть" : "Close"} onClick={() => dialog.current?.close()}>×</Button>
      </div>
      <p className="my-3 break-all rounded-md bg-surface-2 p-3 font-mono text-xs">{address}</p>
      {saved ? <div className="space-y-3">
        <p role="status" className="text-brand">{ru ? "Адрес добавлен в блок-лист." : "Address added to blocklist."}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" onClick={() => dialog.current?.close()}>{ru ? "Готово" : "Done"}</Button>
          {openLink(saved)}
        </div>
      </div> : open && options ? <form className="space-y-3" onSubmit={async event => {
        event.preventDefault();
        if (busy || existing) return;
        const form = new FormData(event.currentTarget);
        const reason = String(form.get("reason") ?? "").trim();
        const valid_until = form.get("expiry") || null;
        setBusy(true); setError("");
        try {
          if (target) {
            const result = await requestNamedList<{ added: number }>(token, {
              action: "add", list: target, entry: { value: address, reason, valid_until },
            });
            if (!result.added) throw new PersonalListError("already_exists");
            setSaved(listPath(target));
          } else {
            const result = await postPersonalList<{ id: string }>(token, { action: "add", address, fields: {
              category: "blacklist", label: String(form.get("label") ?? "").trim() || personalCategoryLabel.blacklist[lang],
              source: "", reason, valid_until,
            } });
            setSaved(defaultPath(result.id));
          }
          window.dispatchEvent(new Event("wallet-lists-changed"));
        } catch (failure) {
          if (failure instanceof PersonalListError && ["already_exists", "not_found"].includes(failure.message)) {
            setRevision(value => value + 1);
          }
          setError(personalListErrorText(failure, lang));
        } finally { setBusy(false); }
      }}>
        <fieldset className="min-w-0 space-y-3" disabled={busy}>
          {options.personal && <p className="break-words text-ink-soft">
            {personalCategoryLabel[options.personal.category][lang]} · {options.personal.label}
            {options.personal.valid_until && " · " + options.personal.valid_until + " UTC"}
          </p>}
          {options.memberships.map(row => {
            const list = options.lists.find(item => item.id === row.list_id);
            if (!list) return null;
            return <p key={row.list_id} className="break-words text-ink-soft">
              {list.category === "custom" ? (ru ? "Пользовательский" : "Custom") : personalCategoryLabel[list.category][lang]} · {list.name}
              {row.valid_until && " · " + row.valid_until + " UTC"}
            </p>;
          })}
          <Field label={ru ? "Чёрный список" : "Blocklist"}>
            <Select className="w-full min-w-0" value={target} onChange={event => { setTarget(event.target.value); setError(""); }}>
              <option value="">{ru ? "Основной чёрный список" : "Default blocklist"}</option>
              {blocklists.map(list => <option key={list.id} value={list.id}>{list.name}</option>)}
            </Select>
          </Field>
          {existing ? <div className="space-y-2">
            <p role="status">{existing.valid_until && existing.valid_until < today
              ? (ru ? "Срок записи истёк. Откройте список для изменения." : "This entry has expired. Open the list to change it.")
              : !target && options.personal?.category === "trusted"
                ? (ru ? "Адрес уже в доверенных. Для смены типа откройте запись." : "This address is trusted. Open its entry to change the category.")
                : (ru ? "Адрес уже в этом списке." : "This address is already in this list.")}</p>
            {openLink(target ? listPath(target) : defaultPath(options.personal!.id))}
          </div> : <>
            {!target && <Field label={ru ? "Метка" : "Label"} optionalLabel={ru ? "необязательно" : "optional"}>
              <Input className="w-full min-w-0" name="label" maxLength={120} placeholder={personalCategoryLabel.blacklist[lang]} />
            </Field>}
            <Field label={ru ? "Причина" : "Reason"} optionalLabel={ru ? "необязательно" : "optional"}><Input className="w-full min-w-0" name="reason" maxLength={500} /></Field>
            <Field label={ru ? "Действует по дату включительно (UTC)" : "Valid through (UTC, inclusive)"} optionalLabel={ru ? "необязательно" : "optional"}>
              <Input type="date" name="expiry" className="w-full min-w-0" min={today} />
            </Field>
            <Button type="submit" size="sm">{ru ? "Добавить в список" : "Add to list"}</Button>
          </>}
        </fieldset>
      </form> : !error && <p role="status">{ru ? "Загружаем списки…" : "Loading lists…"}</p>}
      {error && <p role="alert" className="mt-2 text-warn-text">{error} {!options && <Button size="sm"
        onClick={() => { setRevision(value => value + 1); setError(""); }}>{ru ? "Повторить" : "Retry"}</Button>}</p>}
    </dialog>
  </>;
}

type LiveMatch = {
  id?: string; listId?: string; label: string; category: NamedList["category"];
  reason: string; source?: string; valid_until: string | null;
};

function ListEntrySource({ source, ru }: { source: string; ru: boolean }) {
  const url = personalSourceUrl(source);
  const label = ru ? "Источник записи" : "Entry source";
  return <p className="mt-1 break-words text-ink-soft">{label} · {url
    ? <a href={url} target="_blank" rel="noopener noreferrer" className="text-brand underline underline-offset-2">{new URL(url).hostname} ↗</a>
    : source}</p>;
}

function LiveWalletStatus({ address, lang, token }: Required<Pick<Props, "address" | "lang" | "token">>) {
  const ru = lang === "ru";
  const [matches, setMatches] = useState<LiveMatch[] | null>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let controller: AbortController | undefined;
    let timer: number;
    function refresh() {
      controller?.abort();
      window.clearTimeout(timer);
      setMatches(undefined);
      controller = new AbortController();
      const { signal } = controller;
      timer = window.setTimeout(async () => {
        try {
          const result = await requestNamedList<{ matches: LiveMatch[] }>(token, { action: "walletStatus", address }, signal);
          if (!signal.aborted) setMatches(result.matches);
        } catch {
          if (!signal.aborted) setMatches(null);
        }
      }, 150);
    }
    let midnight: number;
    function schedule() {
      const next = new Date();
      next.setUTCHours(24, 0, 1, 0);
      midnight = window.setTimeout(() => { refresh(); schedule(); }, Math.max(1, next.getTime() - Date.now()));
    }
    refresh();
    schedule();
    window.addEventListener("focus", refresh);
    window.addEventListener("wallet-lists-changed", refresh);
    return () => {
      controller?.abort();
      window.clearTimeout(timer);
      window.clearTimeout(midnight);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("wallet-lists-changed", refresh);
    };
  }, [address, token, retry]);

  const title = ru ? "Личные списки сейчас" : "Current personal lists";
  const conflict = matches?.some(m => m.category === "trusted") && matches.some(m => m.category === "blacklist");
  return <section aria-label={title} aria-live="polite" className="my-2 space-y-1.5 text-xs">
    <h4 className="font-medium text-ink-soft">{title}</h4>
    {matches === undefined ? <p>{ru ? "Сверяем адрес…" : "Checking address…"}</p>
      : matches === null ? <p className="text-warn-text">{ru ? "Списки недоступны." : "Lists unavailable."}{" "}
        <Button variant="quiet" size="sm" onClick={() => setRetry(n => n + 1)}>{ru ? "Повторить" : "Retry"}</Button></p>
      : !matches.length ? <p className="text-ink-soft">{ru ? "Нет действующих меток" : "No active labels"}</p>
      : <>
        {conflict && <p className="font-semibold text-warn-text">{ru ? "Адрес одновременно в чёрном списке и в доверенных." : "Address is both blocked and trusted."}</p>}
        <ul className="space-y-1.5">{matches.map(m => <li key={m.listId ?? m.id} className="break-words">
          <a target="_blank" rel="noopener noreferrer" href={href(m.listId ? namedWalletPath(m.listId, address) : "/lists?entry=" + m.id, lang)}
            className={`inline-flex min-h-11 items-center underline underline-offset-2 wrap-anywhere ${m.category === "blacklist" ? "text-warn-text" : m.category === "trusted" ? "text-brand" : "text-ink"}`}>
            {m.category === "custom" ? (ru ? "Список" : "Custom") : personalCategoryLabel[m.category][lang]} · {m.label} ↗
          </a>
          {m.valid_until && <span className="text-ink-soft"> · {ru ? "по" : "through"} {m.valid_until} UTC</span>}
          {m.reason && <p className="mt-1 text-ink-soft">{m.reason}</p>}
          {m.source?.trim() && <ListEntrySource source={m.source} ru={ru} />}
        </li>)}</ul>
        <p className="text-ink-soft">{ru ? "Личные метки не меняют балл и сохранённый отчёт." : "Personal labels leave the score and saved report unchanged."}</p>
      </>}
  </section>;
}
