"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { TravelCasePicker } from "./TravelCaseLinks";
import Link from "next/link";
import type { Session } from "@supabase/supabase-js";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { validateAddress } from "@/lib/chains/address";
import { browserStorage } from "@/lib/storage/browser";
import {
  walletBookReference, defaultDemoPolicy, type DemoPolicy, cancelReasons, type CancelReason, compareDemoRequisites, demoReply, demoReplyModes, demoRequisites,
  demoTransferProgress, demoTransfers, demoWallets, demoVaspIds, demoVasps, type DemoVaspId,
  transferHistory, transferStatuses, type DemoReplyMode, type DemoState, type DemoTransferId, type TransferStatus,
} from "@/lib/travel-rule/demo";

import type { DemoAction } from "@/lib/travel-rule/sync";
import { useTravelRuleWorkspace } from "./useTravelRuleWorkspace";

const statusText: Record<TransferStatus, Record<Lang, string>> = {
  below_threshold: { ru: "Ниже порога запроса", en: "Below request threshold" },
  manual_review: { ru: "Требуется решение аналитика", en: "Awaiting analyst decision" },
  vasp_missing: { ru: "VASP не найден", en: "VASP not found" },
  vasp_offline: { ru: "VASP недоступен", en: "VASP unavailable" },
  cancelled: { ru: "Запрос отменён", en: "Request cancelled" },
  pending: { ru: "Ожидает ответа", en: "Awaiting response" },
  matched: { ru: "Данные совпали", en: "Data matched" },
  mismatch: { ru: "Расхождение", en: "Data mismatch" },
  wallet_review: { ru: "Ожидает проверки кошелька", en: "Awaiting wallet verification" },
  expired: { ru: "Срок истёк", en: "Deadline expired" },
  held: { ru: "На удержании", en: "On hold" },
  no_response: { ru: "Нет ответа", en: "No response" },
};
const reasonText: Record<CancelReason, Record<Lang, string>> = {
  duplicate: { ru: "Дублирующий запрос", en: "Duplicate request" },
  incorrect: { ru: "Ошибка в реквизитах", en: "Incorrect details" },
  withdrawn: { ru: "Запрос отозван", en: "Request withdrawn" },
};
const network = { tron: "TRON", bitcoin: "BTC" } as const;
const button = "rounded-lg border border-rule px-4 py-2 text-sm hover:border-brand disabled:opacity-50";
const field = "mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm";
const replyText: Record<DemoReplyMode, Record<Lang, string>> = {
  name_format: { ru: "Различаются регистр и пробелы в имени", en: "Name capitalization and spacing differ" },
  matching: { ru: "Совпадающие данные", en: "Matching details" },
  mismatch: { ru: "Различаются сумма и ID получателя", en: "Amount and recipient ID differ" },
  self_hosted: { ru: "Кошелёк получателя под самостоятельным управлением", en: "Self-hosted recipient wallet" },
};
const fieldText = {
  recipientName: { ru: "Имя получателя", en: "Recipient name" },
  chain: { ru: "Сеть", en: "Network" }, asset: { ru: "Актив", en: "Asset" }, amount: { ru: "Сумма", en: "Amount" },
  senderReference: { ru: "ID отправителя", en: "Sender ID" }, senderAddress: { ru: "Адрес отправителя", en: "Sender address" },
  recipientReference: { ru: "ID получателя", en: "Recipient ID" }, recipientAddress: { ru: "Адрес получателя", en: "Recipient address" },
};

export function TravelRuleDemo({ url, publicKey, lang, initialTransfer }: {
  url: string; publicKey: string; lang: Lang; initialTransfer?: DemoTransferId;
}) {
  const client = browserStorage(url, publicKey);
  const [session, setSession] = useState<Session | null>();
  useEffect(() => {
    const { data } = client.auth.onAuthStateChange((_event, current) => setSession(current));
    return () => data.subscription.unsubscribe();
  }, [client]);
  if (session === undefined) return <p role="status">{lang === "ru" ? "Загружаем демонстрацию…" : "Loading the demo…"}</p>;
  const owner = session?.user.id ?? "guest";
  return <DemoWorkspace key={owner} storageKey={`wallet-checker:travel-rule-demo:v1:${owner}`}
    token={session?.access_token} lang={lang} initialTransfer={initialTransfer} />;
}

function DemoWorkspace({ storageKey, token, lang, initialTransfer }: {
  storageKey: string; token?: string; lang: Lang; initialTransfer?: DemoTransferId;
}) {
  const ru = lang === "ru";
  const router = useRouter();
  const { state, status, syncDelayed, legacyWarning, save, refresh, downloadLegacy } = useTravelRuleWorkspace(storageKey, token);
  const locked = status === "loading" || status === "saving" || status === "unavailable";
  const query = useSearchParams();
  const selected = Object.values(demoTransfers).find(transfer => transfer.id === query.get("transfer"))?.id ?? initialTransfer ?? "DEMO-TRON-01";
  const role = query.get("wallet");
  const focused = query.get("transfer") === selected && (role === "sender" || role === "recipient")
    ? demoTransfers[selected][role] : undefined;
  const showBook = query.get("view") === "wallet-book" || Boolean(focused);
  const transferUrl = (id: DemoTransferId) => href(`/travel-rule?transfer=${id}`, lang);
  const walletUrl = (id: DemoTransferId, party: "sender" | "recipient") => `${transferUrl(id)}&wallet=${party}#wallet-book`;
  useEffect(() => {
    const anchor = window.location.hash.slice(1);
    if (anchor === "wallet-book" || anchor === "transfer-details") document.getElementById(anchor)?.scrollIntoView();
  }, [selected, focused]);
  const [filter, setFilter] = useState<"all" | TransferStatus>("all");
  const [search, setSearch] = useState("");
  const term = search.trim();
  const matching = Object.values(demoTransfers).filter(transfer => {
    const provider = demoTransferProgress(state, transfer.id).provider;
    return [provider ?? "", provider ? demoVasps[provider].name : "", transfer.id, transfer.amount, network[transfer.chain], transfer.sender.reference, transfer.recipient.reference]
      .some(value => value.toLowerCase().includes(term.toLowerCase())) ||
    transfer.sender.address.includes(term) || transfer.recipient.address.includes(term);
  });
  const byStatus = (value: TransferStatus) => matching.filter(transfer => demoTransferProgress(state, transfer.id).status === value);
  const queue = filter === "all" ? matching : byStatus(filter);
  const current = queue.find(transfer => transfer.id === selected) ?? queue[0];
  const events = current ? transferHistory(state, current.id) : [];
  const date = (at: string) => `${fmtDateTime(at, lang)} UTC`;

  return <div className="space-y-7">
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span role="status">{{
        loading: ru ? "Загружаем историю аккаунта…" : "Loading account history…",
        saving: ru ? "Сохраняем изменения…" : "Saving changes…",
        ready: token ? (ru ? "История и Wallet Book сохранены в аккаунте." : "History and Wallet Book are saved in your account.")
          : (ru ? "Гостевой режим. История хранится в этом браузере." : "Guest mode. History is stored in this browser."),
        conflict: ru ? "На другом устройстве появились правки. Загружена новая версия. Проверьте её и повторите действие." : "Another device made changes. Review the updated version and retry your action.",
        unavailable: ru ? "Нет связи с историей аккаунта. Обновите данные, чтобы проверить последнее действие." : "Account history is unavailable. Refresh to check the last action.",
        case_unavailable: ru ? "Кейс изменился или недоступен. Выберите его заново." : "Case changed or unavailable. Select it again.",
        local_error: ru ? "Браузер не сохраняет изменения между посещениями." : "This browser cannot retain changes between visits.",
      }[status]}</span>
      {token && <button className={button} disabled={status === "saving" || status === "loading"} onClick={() => void refresh()}>{ru ? "Обновить" : "Refresh"}</button>}
    </div>
    {syncDelayed && <p role="status" className="text-sm text-warn">{ru
      ? "Автообновление задерживается. Показана последняя загруженная версия."
      : "Updates are delayed. Showing the last loaded version."}</p>}
    {legacyWarning && <p className="text-sm text-warn">{ru ? "Часть прежней истории осталась в этом браузере. " : "Some earlier history remains in this browser. "}
      <button className="underline" onClick={downloadLegacy}>{ru ? "Скачать прежнюю копию" : "Download previous copy"}</button></p>}
    <nav aria-label="Travel Rule" className="flex gap-2 text-sm">
      <Link className={button + (!showBook ? " border-brand text-brand" : "")} href={transferUrl(selected)} aria-current={!showBook ? "page" : undefined}>{ru ? "Переводы" : "Transfers"}</Link>
      <Link className={button + (showBook ? " border-brand text-brand" : "")} href={transferUrl(selected) + "&view=wallet-book"} aria-current={showBook ? "page" : undefined}>Wallet Book</Link>
    </nav>
    {!showBook && <><details className="glass rounded-xl p-4 text-sm">
      <summary className="cursor-pointer font-medium">{ru ? "Правила новых попыток" : "New attempt rules"} · {policyText(state.policy, lang)}</summary>
      <PolicyForm key={JSON.stringify(state.policy)} policy={state.policy ?? defaultDemoPolicy} save={save} lang={lang} locked={locked} />
    </details>
    <div className="grid items-start gap-5 md:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
      <section className="glass min-w-0 space-y-4 rounded-xl p-5">
        <h2 className="text-xl font-semibold">{ru ? "Очередь переводов" : "Transfer queue"}</h2>
        <label className="block text-sm">{ru ? "Поиск переводов" : "Search transfers"}
          <input type="search" className={field} value={search} onChange={e => setSearch(e.target.value)}
            placeholder={ru ? "ID, адрес, сеть или сумма" : "ID, address, network or amount"} />
        </label>
        <label className="block text-sm">{ru ? "Фильтр по статусу" : "Filter by status"}
          <select className={field} value={filter} onChange={event => setFilter(event.target.value as typeof filter)}>
            <option value="all">{ru ? "Все статусы" : "All statuses"} · {matching.length}</option>
            {transferStatuses.map(status => <option key={status} value={status}>{statusText[status][lang]} · {byStatus(status).length}</option>)}
          </select>
        </label>
        <ul className="space-y-2">
          {queue.map(transfer => {
            const { status, provider, replyMode } = demoTransferProgress(state, transfer.id);
            return <li key={transfer.id}>
              <button type="button" aria-pressed={current?.id === transfer.id}
                className={`w-full rounded-lg border p-3 text-left text-sm ${current?.id === transfer.id ? "border-brand bg-paper" : "border-rule hover:border-brand"}`}
                onClick={() => router.push(transferUrl(transfer.id), { scroll: false })}>
                <span className="block font-semibold">{network[transfer.chain]} · {transfer.amount}</span>
                {provider && <span className="block text-ink-soft">{demoVasps[provider].name}</span>}
                {replyMode === "self_hosted" && <span className="block text-ink-soft">{ru ? "Личный кошелёк" : "Self-hosted wallet"}</span>}
                <span className="mt-1 block text-ink-soft">{transfer.id} · {statusText[status][lang]}</span>
              </button>
            </li>;
          })}
        </ul>
        {!queue.length && <div className="space-y-2 text-sm text-ink-soft" role="status">
          <p>{ru ? "Нет переводов по выбранным условиям." : "No transfers match your filters."}</p>
          <button className="text-brand underline" onClick={() => { setSearch(""); setFilter("all"); }}>
            {ru ? "Сбросить фильтры" : "Clear filters"}
          </button>
        </div>}
      </section>

      {current && <section id="transfer-details" className="scroll-mt-24 glass min-w-0 space-y-4 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">{current.id}</h2>
          <TransferCase key={current.id} transfer={current.id} lang={lang} token={token}
            resume={query.get("transfer") === current.id ? query.get("resume") : null} />
        </div>
        {token && <fieldset disabled={locked} className="min-w-0">
          <TravelCasePicker key={current.id} token={token} lang={lang} transfer={current.id} links={state.caseLinks} save={save} />
        </fieldset>}
        <dl className="space-y-2 text-sm">
          <div><dt className="text-ink-soft">{ru ? "Сумма" : "Amount"}</dt><dd>{current.amount}</dd></div>
          {[{ name: ru ? "Отправитель" : "Sender", party: "sender" as const, wallet: current.sender },
            { name: ru ? "Получатель" : "Recipient", party: "recipient" as const, wallet: current.recipient }].map(({ name, party, wallet }) =>
            <div key={wallet.reference}><dt className="text-ink-soft">{name} · {wallet.reference}</dt>
              <dd className="break-all font-mono">{wallet.address}</dd><dd><Link className="text-brand underline" href={walletUrl(current.id, party)}>Wallet Book · {wallet.reference}</Link></dd></div>)}
        </dl>
        <fieldset disabled={locked}><TransferScenario recipientUrl={walletUrl(current.id, "recipient")} key={current.id} id={current.id} state={state} lang={lang} save={change => {
          save(change);
          if (selected !== current.id) router.replace(transferUrl(current.id), { scroll: false });
          setFilter("all");
        }} /></fieldset>
        <div className="border-t border-rule pt-4">
          <h3 className="font-semibold">{ru ? "История статусов" : "Status history"}</h3>
          <ol className="mt-2 space-y-2 text-sm" aria-live="polite">
            {events.map(({ status, at, event }, index) => <li key={`${at}:${index}`}>
              {statusText[status][lang]} <span className="text-ink-soft">· {date(at)}</span>
              {event?.type === "reply" && <p className="text-ink-soft">{replyText[event.mode][lang]}</p>}
              {event?.type === "vasp" && event.provider && <p className="text-ink-soft">{demoVasps[event.provider].name} · {event.provider}</p>}
              {event?.type === "cancel" && <p className="text-ink-soft">{reasonText[event.reason][lang]}</p>}
              {event?.type === "recheck_wallet" && <p>{ru ? "Требуется повторное подтверждение контроля кошелька" : "Fresh wallet verification required"}</p>}
              {event?.type === "approve" && <p>{ru ? "Подтверждено аналитиком" : "Approved by analyst"}</p>}
              {event?.type === "resend" && status !== "below_threshold" && <p className="text-ink-soft">{ru ? "Повторная отправка · срок до" : "Request resent · due"} {date(event.dueAt)}</p>}
              {event?.type === "restart" && <p className="text-ink-soft">{ru ? "Новая попытка" : "New attempt"}</p>}
              {(event?.type === "restart" || event?.type === "resend") && <p>{policyText(event.policy, lang)}</p>}
              {event?.type === "deadline" && event.outcome && <p>{statusText[event.outcome][lang]}</p>}
              {event?.type === "deadline" && !event.outcome && <p className="text-ink-soft">{ru ? "Истёк срок завершения сценария" : "The scenario deadline passed"}</p>}
              {event?.type === "wallet" && <p className="text-ink-soft">{ru ? "Есть подтверждение в Wallet Book" : "Wallet Book verification recorded"}</p>}
            </li>)}
          </ol>
        </div>
      </section>}
    </div>

    </>}
    {showBook && <fieldset disabled={locked}><WalletBook onReturn={() => setFilter("all")} focused={focused} returnUrl={`${transferUrl(selected)}#transfer-details`} transfer={selected} lang={lang} state={state} save={save} /></fieldset>}
  </div>;
}

const caseIntentKey = "wallet-checker:travel-rule:open-case";

function TransferCase({ transfer, lang, token, resume }: {
  transfer: DemoTransferId; lang: Lang; token?: string; resume: string | null;
}) {
  const ru = lang === "ru";
  const router = useRouter();
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const transferPath = href(`/travel-rule?transfer=${transfer}`, lang);
  const loginUrl = (path: string) => `${href("/account", lang)}?${new URLSearchParams({ next: path + "#transfer-details" })}`;
  const open = useCallback(async () => {
    if (!token || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(false);
    try {
      const response = await fetch("/api/travel-rule/case", {
        method: "POST", signal: controller.signal,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ transferId: transfer, lang }),
      });
      if (!response.ok) throw new Error("case_unavailable");
      const { id } = await response.json() as { id: string };
      if (!controller.signal.aborted) router.push(href(`/cases/${id}`, lang));
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      request.current = null;
    }
  }, [lang, router, token, transfer]);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!token || !resume) return;
    const timer = window.setTimeout(() => {
      try {
        if (sessionStorage.getItem(caseIntentKey) !== `${transfer}:${resume}`) return;
        sessionStorage.removeItem(caseIntentKey);
      } catch { return; }
      void open();
    }, 0);
    return () => clearTimeout(timer);
  }, [open, resume, token, transfer]);

  if (!token) return <a className={button} href={loginUrl(transferPath)} onClick={event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    try {
      const nonce = crypto.randomUUID();
      sessionStorage.setItem(caseIntentKey, `${transfer}:${nonce}`);
      event.currentTarget.href = loginUrl(`${transferPath}&resume=${nonce}`);
    } catch { /* Keep the transfer link when session storage is unavailable. */ }
  }}>{ru ? "Войти, чтобы открыть кейс" : "Sign in to open a case"}</a>;
  return <div className="space-y-2">
    <button className={button} disabled={busy} onClick={() => void open()}>{busy
      ? (ru ? "Открываем кейс…" : "Opening case…")
      : (ru ? "Открыть кейс" : "Open case")}</button>
    {error && <p className="text-sm text-warn" role="status">{ru ? "Не удалось открыть демо-кейс. Попробуйте ещё раз." : "Could not open the demo case. Try again."}</p>}
  </div>;
}

type DemoSave = (action: DemoAction) => void;

function policyText(policy: DemoPolicy = defaultDemoPolicy, lang: Lang) {
  const ru = lang === "ru";
  const action = policy.timeout === "hold" ? (ru ? "Удержать при просрочке" : "Hold on timeout")
    : (ru ? "Отметить просрочку" : "Record timeout");
  const parts = [policy.hours + (ru ? " ч" : " h"), action];
  if (policy.minimumUSDT || policy.minimumBTC) parts.push((ru ? "Порог" : "Threshold") + " " + (policy.minimumUSDT ?? "0") + " USDT / " + (policy.minimumBTC ?? "0") + " BTC");
  if (policy.nameMatch === "normalized") parts.push(ru ? "Без учёта регистра и пробелов" : "Normalize name case and spacing");
  if (policy.inbound === "manual") parts.push(ru ? "Подтверждает аналитик" : "Analyst approval");
  return parts.join(" · ");
}

function PolicyForm({ policy, save, lang, locked }: { policy: DemoPolicy; save: DemoSave; lang: Lang; locked: boolean }) {
  const ru = lang === "ru";
  return <form onSubmit={e => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    save({ type: "policy", policy: {
      hours: Number(data.get("hours")), timeout: data.get("timeout") === "hold" ? "hold" : "record",
      minimumUSDT: String(data.get("minimumUSDT")).replace(",", "."), minimumBTC: String(data.get("minimumBTC")).replace(",", "."),
      nameMatch: data.get("nameMatch") === "normalized" ? "normalized" : "exact",
      inbound: data.get("inbound") === "manual" ? "manual" : "auto",
    } });
  }}>
    <p className="my-3 text-ink-soft">{ru ? "Правила действуют для обеих сетей со следующей попытки. Текущие сроки сохранятся." : "Applies to both networks from the next attempt. Current deadlines stay unchanged."}</p>
    <fieldset disabled={locked} className="flex min-w-0 flex-wrap items-end gap-3">
      <label>{ru ? "Срок ответа в часах (1–168)" : "Response hours (1–168)"}
        <input name="hours" type="number" required min={1} max={168} step={1} defaultValue={policy.hours} className={field} />
      </label>
      <label>{ru ? "При просрочке" : "On timeout"}
        <select name="timeout" defaultValue={policy.timeout} className={field}>
          <option value="record">{ru ? "Отметить просрочку" : "Record timeout"}</option>
          <option value="hold">{ru ? "Удержать перевод" : "Hold transfer"}</option>
        </select>
      </label>
      {(["USDT", "BTC"] as const).map(asset => <label key={asset}>{ru ? "Запрашивать от" : "Request from"} ({asset})
        <input className={field} type="text" inputMode="decimal" required name={"minimum" + asset}
          pattern={asset === "BTC" ? "[0-9]{1,30}([.,][0-9]{1,8})?" : "[0-9]{1,30}([.,][0-9]{1,6})?"}
          defaultValue={(asset === "BTC" ? policy.minimumBTC : policy.minimumUSDT) ?? "0"} />
      </label>)}
      <label>{ru ? "Сверка имени" : "Name matching"}
        <select aria-label={ru ? "Сверка имени" : "Name matching"} className={field} name="nameMatch" defaultValue={policy.nameMatch ?? "exact"}>
          <option value="exact">{ru ? "Точное совпадение" : "Exact match"}</option>
          <option value="normalized">{ru ? "Без учёта регистра и лишних пробелов" : "Ignore case and extra spaces"}</option>
        </select>
      </label>
      <label>{ru ? "Входящие с совпадающими данными" : "Matching inbound transfers"}
        <select aria-label={ru ? "Входящие с совпадающими данными" : "Matching inbound transfers"} className={field} name="inbound" defaultValue={policy.inbound ?? "auto"}>
          <option value="auto">{ru ? "Завершать автоматически" : "Complete automatically"}</option>
          <option value="manual">{ru ? "Передавать аналитику" : "Send to analyst"}</option>
        </select>
      </label>
      <button className={button}>{ru ? "Сохранить правила" : "Save rules"}</button>
    </fieldset>
  </form>;
}

function RequestActions({ id, lang, save, active, blocked, policy }: { policy?: DemoPolicy; blocked: boolean; id: DemoTransferId; lang: Lang; save: DemoSave; active: boolean }) {
  const ru = lang === "ru";
  const [action, setAction] = useState<"cancel" | "resend">();
  const [reason, setReason] = useState<CancelReason | "">("");
  if (!action) return <div className="flex flex-wrap gap-2">
    {!blocked && <button type="button" className={button} onClick={() => setAction("resend")}>{ru ? "Отправить повторно" : "Resend request"}</button>}
    {active && <button type="button" className={button + " text-warn"} onClick={() => setAction("cancel")}>{ru ? "Отменить запрос" : "Cancel request"}</button>}
  </div>;
  return <form className="space-y-3 rounded-lg border border-rule p-3 text-sm" onSubmit={event => {
    event.preventDefault();
    if (action === "cancel") {
      if (!reason) return;
      save({ type: "cancel", transfer: id, reason });
    } else save({ type: "resend", transfer: id });
    setAction(undefined);
  }}>
    {action === "cancel" ? <label className="block">{ru ? "Причина отмены" : "Cancellation reason"}
      <select required className={field} value={reason} onChange={event => setReason(event.target.value as CancelReason)}>
        <option value="">{ru ? "Выберите причину" : "Choose a reason"}</option>
        {cancelReasons.map(item => <option key={item} value={item}>{reasonText[item][lang]}</option>)}
      </select>
    </label> : <p>{ru ? "Новая попытка" : "New attempt"} · {policyText(policy, lang)}</p>}
    <p className="text-ink-soft">{ru ? "История сохранится. Действие только в демо, без отправки данных." : "History is retained. This demo sends no data to a counterparty."}</p>
    <div className="flex flex-wrap gap-2">
      <button className={button} disabled={action === "cancel" && !reason}>{action === "cancel"
        ? (ru ? "Подтвердить отмену" : "Confirm cancellation") : (ru ? "Подтвердить повтор" : "Confirm resend")}</button>
      <button type="button" className={button} onClick={() => setAction(undefined)}>{ru ? "Назад" : "Back"}</button>
    </div>
  </form>;
}

function VaspDirectory({ id, lang, save, provider }: { id: DemoTransferId; lang: Lang; save: DemoSave; provider?: DemoVaspId | null }) {
  const [query,setQuery] = useState("");
  const ru = lang === "ru";
  const chain = demoTransfers[id].chain;
  const results = demoVaspIds.filter(code => demoVasps[code].networks.includes(chain)
    && (code + " " + demoVasps[code].name).toLowerCase().includes(query.trim().toLowerCase()));
  const labels = ru ? { online:"Доступен", offline:"Недоступен", silent:"Без ответа" }
    : { online:"Online", offline:"Offline", silent:"No reply" };
  return <details className="rounded-lg border border-rule p-3 text-sm">
    <summary className="cursor-pointer font-medium">{ru ? "Справочник VASP" : "VASP directory"} · {network[chain]}
      {provider && " · " + demoVasps[provider].name}</summary>
    <p className="my-2 text-ink-soft">{ru ? "Вымышленные участники для проверки сценариев. Внешних запросов нет." : "Fictional providers for testing. No external requests."}</p>
    <input type="search" className={field} aria-label={ru ? "Поиск VASP" : "Search VASP"} placeholder={ru ? "Название или ID" : "Name or ID"}
      value={query} onChange={event=>setQuery(event.target.value)} />
    <ul className="my-2 divide-y divide-rule">{results.map(code => {
      const item=demoVasps[code];
      return <li key={code}><button type="button" aria-pressed={provider===code} disabled={provider===code}
        className="flex w-full flex-wrap justify-between gap-2 rounded-md p-2 text-left hover:bg-paper aria-pressed:bg-paper aria-pressed:text-brand"
        onClick={()=>save({type:"vasp",transfer:id,provider:code})}>
        <span>{item.name} · {code}</span><span>{labels[item.mode]}</span>
      </button></li>;
    })}</ul>
    {!results.length && <p className="my-2">{ru ? "Совпадений нет" : "No matches"}</p>}
    <button type="button" className={button} disabled={provider===null} onClick={()=>save({type:"vasp",transfer:id,provider:null})}>
      {ru ? "Отметить, что VASP не найден" : "Mark VASP as missing"}</button>
  </details>;
}

function TransferScenario({ id, state, lang, save, recipientUrl }: { recipientUrl: string; id: DemoTransferId; state: DemoState; lang: Lang; save: DemoSave }) {
  const ru = lang === "ru";
  const [mode, setMode] = useState<DemoReplyMode>("matching");
  const progress = demoTransferProgress(state, id);
  const expected = demoRequisites(id);
  const comparison = progress.replyMode && compareDemoRequisites(expected, demoReply(id, progress.replyMode), progress.policy);
  const date = (at: number) => `${fmtDateTime(new Date(at).toISOString(), lang, true)} UTC`;
  return <section className="space-y-4 border-t border-rule pt-4" aria-label={ru ? "Сверка реквизитов" : "Transfer reconciliation"}>
    <h3 className="font-semibold">{ru ? "Сверка реквизитов" : "Transfer reconciliation"}</h3>
    <div className="flex flex-wrap justify-between gap-2 text-sm">
      <span>{ru ? "Попытка" : "Attempt"} · {progress.attempt}</span>
      {progress.active && !progress.blocked && <span className={progress.remainingHours <= 2 ? "font-bold text-red-400" : progress.remainingHours <= 6 ? "text-warn" : progress.remainingHours <= 24 ? "text-brand" : "text-ink-soft"}>
        {ru ? "До срока ответа" : "Time left"} · {progress.remainingHours} {ru ? "ч" : "h"}
      </span>}
    </div>
    <dl className="grid gap-3 sm:grid-cols-2 text-sm">
      <div><dt className="text-ink-soft">{ru ? "Время в сценарии" : "Scenario clock"}</dt><dd>{date(progress.at)}</dd></div>
      <div><dt className="text-ink-soft">{ru ? "Срок ответа в сценарии" : "Scenario response deadline"}</dt><dd>{progress.blocked || progress.status === "below_threshold" ? "—" : date(progress.dueAt)}</dd></div>
    </dl>
    <p role="status" className={progress.status === "mismatch" || progress.status === "expired" ? "text-sm text-warn" : "text-sm"}>
      {statusText[progress.status][lang]}
    </p>
    {progress.status === "manual_review" && <button type="button" className={button} onClick={() => save({ type: "approve", transfer: id })}>
      {ru ? "Подтвердить входящий перевод" : "Approve inbound transfer"}
    </button>}
    {progress.status === "wallet_review" && <p className="text-sm text-ink-soft">
      {ru ? "Для завершения подтвердите контроль над кошельком получателя в демо." : "To complete the scenario, verify the recipient wallet in the demo."}{" "}
      <Link className="text-brand underline" href={recipientUrl}>Wallet Book · {demoTransfers[id].recipient.reference}</Link>
    </p>}
    {(progress.status === "pending" || progress.blocked) &&
      <VaspDirectory id={id} lang={lang} save={save} provider={progress.provider} />}
    {progress.blocked && <p className="text-sm text-warn">{ru ? "Выберите доступного участника в справочнике или отмените запрос." : "Choose an available provider in the directory or cancel the request."}</p>}
    <p className="text-sm text-ink-soft">{ru ? "Условия попытки" : "Attempt rules"} · {policyText(progress.policy, lang)}</p>
    {progress.active && progress.silent && <p className="text-sm text-ink-soft">{ru ? "В этом сценарии участник не отвечает. Перейдите к сроку ответа." : "The provider will not reply in this scenario. Advance to the deadline."}</p>}
    {progress.active && !progress.blocked ? <>
      {!progress.silent && <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); save({ type: "reply", transfer: id, mode }); }}>
        <label className="min-w-0 basis-full text-sm sm:flex-1 sm:basis-48">{ru ? "Вариант демо-ответа" : "Demo reply"}
          <select className={field} value={mode} onChange={event => setMode(event.target.value as DemoReplyMode)}>
            {demoReplyModes.map(value => <option key={value} value={value}>{replyText[value][lang]}</option>)}
          </select>
        </label>
        <button className={`${button} bg-brand font-semibold text-brand-ink`} disabled={progress.replyMode === mode}>
          {ru ? "Получить демо-ответ" : "Receive demo reply"}
        </button>
      </form>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => save({ type: "advance", transfer: id, amount: "hour" })}>
          {ru ? "Вперёд на час" : "Advance one hour"}
        </button>
        <button type="button" className={button} onClick={() => save({ type: "advance", transfer: id, amount: "deadline" })}>
          {ru ? "Перейти к сроку ответа" : "Advance to deadline"}
        </button>
      </div>
    </> : (progress.status === "matched" || progress.status === "below_threshold") && <button type="button" className={button} onClick={() => save({ type: "restart", transfer: id })}>
      {ru ? "Новая попытка" : "New attempt"}
    </button>}
    {progress.status !== "matched" && progress.status !== "below_threshold" && <RequestActions key={progress.attempt + ":" + progress.status + ":" + progress.at + policyText(state.policy, lang)} policy={state.policy}
      id={id} lang={lang} save={save} active={progress.active || progress.status === "held"} blocked={progress.blocked} />}
    {comparison && <details open className="rounded-lg border border-rule p-3 text-sm">
      <summary className="cursor-pointer font-medium">{ru ? "Запрошено и получено" : "Requested and received"}</summary>
      <table className="mt-2 w-full table-fixed text-left text-xs sm:text-sm">
        <thead className="border-b border-rule text-ink-soft">
          <tr>
            <th scope="col" className="w-[29%] py-2 pr-2 font-medium">{ru ? "Поле" : "Field"}</th>
            <th scope="col" className="px-2 py-2 font-medium">{ru ? "Запрошено" : "Requested"}</th>
            <th scope="col" className="px-2 py-2 font-medium">{ru ? "Получено" : "Received"}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-rule">
          {comparison.map(row => <tr key={row.field} className="align-top">
            <th scope="row" className={`break-words py-2 pr-2 font-medium ${row.matches ? "" : "text-warn"}`}>{fieldText[row.field][lang]}</th>
            <td className="break-all px-2 py-2 font-mono">{row.expected}</td>
            <td className="break-all px-2 py-2 font-mono">
              <span>{row.received}</span>
              {!row.matches && <span className="block break-words font-sans text-xs font-medium text-warn">{ru ? "Расхождение" : "Mismatch"}</span>}
            </td>
          </tr>)}
        </tbody>
      </table>
    </details>}
  </section>;
}

function WalletBook({ lang, state, save, focused, returnUrl, transfer, onReturn }: { onReturn: () => void; focused?: typeof demoWallets[number]; returnUrl: string; transfer: DemoTransferId; lang: Lang; state: DemoState; save: DemoSave }) {
  const ru = lang === "ru";
  const [reference, setReference] = useState("");
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const remaining = demoWallets.filter(wallet => !state.wallets.some(entry => entry.reference === wallet.reference));
  const walletMatches = (wallet: typeof demoWallets[number], entry: DemoState["wallets"][number]) =>
    [wallet.address, wallet.reference, entry.holder?.name, network[wallet.chain]].some(value => value?.toLowerCase().includes(term));
  const rows = state.wallets.flatMap(entry => {
    const known = demoWallets.find(wallet => wallet.reference === entry.reference);
    const wallet = known ?? (entry.location && { ...entry.location, reference: entry.reference });
    if (!wallet || (focused ? wallet.reference !== focused.reference : !walletMatches(wallet, entry))) return [];
    return [{ wallet, entry }];
  });
  return <section id="wallet-book" className="glass scroll-mt-24 space-y-4 rounded-xl p-5">
    <h2 className="text-xl font-semibold">Wallet Book</h2>
    {focused && <div className="space-y-2">
      <Link className="text-sm text-brand underline" href={returnUrl} onClick={onReturn}>← {ru ? "К переводу" : "Back to transfer"} · {transfer}</Link>
      {remaining.includes(focused) && <div className="space-y-2">
        <h3 className="font-semibold">{network[focused.chain]} · {focused.reference}</h3>
        <p className="break-all font-mono text-sm">{focused.address}</p>
        <button className={button} onClick={() => save({ type: "add", reference: focused.reference })}>{ru ? "Добавить кошелёк" : "Add wallet"}</button>
      </div>}
    </div>}
    {!focused && <RegisterWallet state={state} save={save} lang={lang} />}
    {!focused && remaining.length > 0 && <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
      event.preventDefault();
      if (!remaining.some(wallet => wallet.reference === reference)) return;
      save({ type: "add", reference });
      setReference("");
    }}>
      <label className="min-w-0 flex-1 text-sm">{ru ? "Тестовый кошелёк" : "Demo wallet"}
        <select className={field} value={reference} onChange={event => setReference(event.target.value)} required>
          <option value="">{ru ? "Выберите адрес из сценария" : "Select an address from the demo"}</option>
          {remaining.map(wallet => <option key={wallet.reference} value={wallet.reference}>{network[wallet.chain]} · {wallet.reference}</option>)}
        </select>
      </label>
      <button className={button} disabled={!reference}>{ru ? "Добавить кошелёк" : "Add wallet"}</button>
    </form>}
    {!focused && <label className="block text-sm">{ru ? "Поиск по адресу, держателю или ID" : "Search by address, holder or ID"}
      <input type="search" className={field} value={search} onChange={e => setSearch(e.target.value)} />
    </label>}
    {!focused && rows.length === 0 && <p role="status">{ru ? "Кошельки не найдены" : "No wallets found"}</p>}
    <ul className="divide-y divide-rule">
      {rows.map(({ wallet, entry }) => <li key={wallet.reference} className="space-y-2 py-3">
          <h3 className="font-semibold">{network[wallet.chain]} · {wallet.reference === wallet.address ? entry.holder?.name : wallet.reference}</h3>
          <p className="break-all font-mono text-sm">{wallet.address}</p>
          <p className="text-sm">{entry.confirmed
            ? (ru ? "Подтверждено в демо" : "Verified in demo")
            : (ru ? "Ожидает подтверждения контроля" : "Awaiting wallet verification")}</p>
          {entry.holder && <p>{entry.holder.name} · {entry.holder.kind === "person" ? (ru ? "Физическое лицо" : "Individual") : (ru ? "Организация" : "Organization")}</p>}
          <WalletEntryActions key={JSON.stringify(entry.holder) ?? "empty"} entry={entry} save={save} lang={lang} />
          <details className="text-sm text-ink-soft">
            <summary className="cursor-pointer text-brand">{ru ? "Тестовая запись проверки" : "Demo verification record"}</summary>
            <p className="mt-1">{ru ? "Условная проверка в сценарии" : "Simulated verification"} · {fmtDateTime(entry.at, lang)} UTC</p>
          </details>
          <button className={button} onClick={() => {
            save({ type: "verify", reference: wallet.reference, confirmed: !entry.confirmed });
          }}>{entry.confirmed ? (ru ? "Вернуть на проверку" : "Reset verification") : (ru ? "Подтвердить в демо" : "Verify in demo")}</button>
        </li>)}
    </ul>
  </section>;
}

function WalletEntryActions({ entry, save, lang }: { entry: DemoState["wallets"][number]; save: DemoSave; lang: Lang }) {
  const ru = lang === "ru";
  const [removing, setRemoving] = useState(false);
  return <div className="space-y-2">
    <details className="text-sm">
      <summary className="cursor-pointer text-brand">{ru ? "Изменить держателя" : "Edit holder"}</summary>
      <form className="my-2 flex flex-wrap items-end gap-2" onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const name = String(data.get("name")).trim();
        if (name) save({ type: "holder", reference: entry.reference, holder: { name, kind: data.get("kind") === "organization" ? "organization" : "person" } });
      }}>
        <label>{ru ? "Условное имя держателя" : "Demo holder name"}
          <input name="name" className={field} required maxLength={80} pattern=".*\S.*" defaultValue={entry.holder?.name ?? ""} />
        </label>
        <label>{ru ? "Тип держателя" : "Holder type"}
          <select className={field} name="kind" aria-label={ru ? "Тип держателя" : "Holder type"} defaultValue={entry.holder?.kind ?? "person"}>
            <option value="person">{ru ? "Физическое лицо" : "Individual"}</option>
            <option value="organization">{ru ? "Организация" : "Organization"}</option>
          </select>
        </label>
        <button className={button}>{ru ? "Сохранить держателя" : "Save holder"}</button>
        {entry.confirmed && <p className="basis-full">{ru ? "После изменения потребуется подтверждение контроля." : "Changing the holder requires fresh verification."}</p>}
      </form>
    </details>
    {removing ? <div className="flex flex-wrap items-center gap-2 text-sm">
      <span>{ru ? "Убрать запись из Wallet Book?" : "Remove this entry from Wallet Book?"}</span>
      <button className={button} onClick={() => save({ type: "remove_wallet", reference: entry.reference })}>{ru ? "Убрать запись" : "Confirm removal"}</button>
      <button className={button} onClick={() => setRemoving(false)}>{ru ? "Оставить" : "Keep wallet"}</button>
    </div> : <button className="text-sm underline" onClick={() => setRemoving(true)}>{ru ? "Удалить из Wallet Book" : "Remove from Wallet Book"}</button>}
  </div>;
}

function RegisterWallet({ state, save, lang }: { state: DemoState; save: DemoSave; lang: Lang }) {
  const ru = lang === "ru";
  const [message, setMessage] = useState("");
  const [checking, setChecking] = useState(false);
  const [submitted, setSubmitted] = useState<string>();
  const stored = submitted && state.wallets.some(entry => entry.reference === submitted);
  return <details className="rounded-lg border border-rule p-3 text-sm">
    <summary className="cursor-pointer font-medium">{ru ? "Добавить по адресу" : "Add by address"}</summary>
    <form className="mt-3 grid gap-3 sm:grid-cols-2" onChange={() => { setMessage(""); setSubmitted(undefined); }} onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = new FormData(form);
      setChecking(true);
      setSubmitted(undefined);
      try {
        const result = await validateAddress(String(data.get("address")));
        if (!result.ok || result.chain !== data.get("network")) {
          setMessage(ru ? "Проверьте адрес и выбранную сеть." : "Check the address and selected network.");
          return;
        }
        const location = { chain: result.chain, address: result.address };
        if (state.wallets.some(entry => entry.reference === walletBookReference(location))) {
          setMessage(ru ? "Этот адрес уже есть в Wallet Book." : "This address is already in Wallet Book.");
          return;
        }
        const name = String(data.get("name")).trim();
        if (!name) return;
        setSubmitted(walletBookReference(location));
        await save({ type: "register_wallet", location, holder: { name, kind: data.get("kind") === "organization" ? "organization" : "person" } });
      } finally {
        setChecking(false);
      }
    }}>
      <label>{ru ? "Сеть" : "Network"}<select className={field} name="network"><option value="tron">TRON</option><option value="bitcoin">BTC</option></select></label>
      <label>{ru ? "Адрес" : "Address"}<input className={field} name="address" required maxLength={100} autoComplete="off" spellCheck={false} /></label>
      <label>{ru ? "Условное имя держателя" : "Demo holder name"}<input className={field} name="name" required pattern=".*\S.*" maxLength={80} /></label>
      <label>{ru ? "Тип держателя" : "Holder type"}<select className={field} name="kind">
        <option value="person">{ru ? "Физическое лицо" : "Individual"}</option>
        <option value="organization">{ru ? "Организация" : "Organization"}</option>
      </select></label>
      <button className={button} disabled={checking}>{ru ? "Добавить в реестр" : "Add to register"}</button>
      {message && <p role="status">{message}</p>}
      {stored && <p role="status">{ru ? "Адрес добавлен в реестр." : "Address added to Wallet Book."}</p>}
    </form>
  </details>;
}
