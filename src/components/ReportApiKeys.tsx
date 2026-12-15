"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { integrationScopeLabels, integrationScopes, type IntegrationScope } from "@/lib/integrations/model";
import { useBrowserSession } from "@/lib/storage/use-session";
import { AlertWebhookSettings } from "./AlertWebhookSettings";

const button = "inline-flex min-h-10 items-center rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand disabled:opacity-50";
const primary = `${button} bg-brand font-semibold text-brand-ink`;
const field = "mt-1 block min-h-10 w-full rounded-lg border border-rule bg-paper px-3 py-2";
const path = "/api/integrations/keys";
type KeySummary = { id: string; label: string; expires_at: string; scope: IntegrationScope };

export function ReportApiKeys({ lang, url, publicKey }: { lang: Lang; url: string; publicKey: string }) {
  const session = useBrowserSession(url, publicKey);
  const ru = lang === "ru";
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    const query = new URLSearchParams({ next: href("/integrations", lang) });
    return <Link className={button} href={`${href("/account", lang)}?${query}`}>{ru ? "Войти через кабинет" : "Sign in through your account"}</Link>;
  }
  return <div key={session.user.id} className="space-y-4">
    <Keys token={session.access_token} lang={lang} />
    <AlertWebhookSettings token={session.access_token} lang={lang} />
  </div>;
}

function Keys({ lang, token }: { lang: Lang; token: string }) {
  const ru = lang === "ru";
  const [keys, setKeys] = useState<KeySummary[]>();
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [label, setLabel] = useState("");
  const [days, setDays] = useState(30);
  const [scope, setScope] = useState<IntegrationScope>("reports:read");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<string>();
  const [message, setMessage] = useState("");
  const [secret, setSecret] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    void fetch(path, { cache: "no-store", headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("unavailable");
        const result = await response.json();
        if (!controller.signal.aborted) { setKeys(result.keys); setFailed(false); }
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [token, refresh]);

  async function change(method: "POST" | "PATCH", body: { label: string; days: number; scope: IntegrationScope } | { id: string }) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(path, { method, cache: "no-store",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) {
        if (result.error === "key_limit") {
          setMessage(ru ? "Уже есть 10 действующих ключей. Отзовите ненужный ключ." : "You already have 10 active keys. Revoke a key you no longer use.");
          return;
        }
        throw new Error("unavailable");
      }
      if (method === "POST") { setLabel(""); setSecret(result.secret); }
      else { setConfirm(undefined); setMessage(ru ? "Ключ отозван." : "Key revoked."); }
    } catch {
      setMessage(ru ? "Действие не подтверждено. Проверьте список ключей." : "The action could not be confirmed. Check the key list.");
    } finally {
      setRefresh(value => value + 1);
      setBusy(false);
    }
  }

  function create(event: FormEvent) {
    event.preventDefault();
    if (!secret && label.trim() && keys && keys.length < 10 && !failed) void change("POST", { label: label.trim(), days, scope });
  }

  return <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
    <div className="min-w-0 space-y-4">
      <form className="glass space-y-3 rounded-xl p-4 sm:p-5" onSubmit={create}>
        <h2 className="text-lg font-semibold">{ru ? "Новый ключ" : "New key"}</h2>
        <p className="text-sm text-ink-soft">{ru ? "Выберите, что интеграция сможет делать от имени этого аккаунта."
          : "Select what the integration can do for this account."}</p>
        <label className="block text-sm">{ru ? "Название ключа" : "Key name"}
          <input className={field} value={label} onChange={event => setLabel(event.target.value)} required maxLength={60} />
        </label>
        <label className="block text-sm">{ru ? "Доступ" : "Access"}
          <select className={field} value={scope} onChange={event => setScope(event.target.value as IntegrationScope)}>
            {integrationScopes.map(value => <option value={value} key={value}>{integrationScopeLabels[value][lang]}</option>)}
          </select>
        </label>
        <label className="block text-sm">{ru ? "Срок действия" : "Expires in"}
          <select className={field} value={days} onChange={event => setDays(Number(event.target.value))}>
            <option value={30}>{ru ? "30 дней" : "30 days"}</option>
            <option value={90}>{ru ? "90 дней" : "90 days"}</option>
          </select>
        </label>
        <button className={primary} disabled={busy || !label.trim() || Boolean(secret) || !keys || keys.length >= 10 || failed}>
          {ru ? "Создать ключ" : "Create key"}
        </button>
      </form>
      {secret && <section aria-label={ru ? "Новый ключ API" : "New API key"} className="glass space-y-3 rounded-xl border-brand p-4 sm:p-5">
        <p className="text-sm">{ru ? "Скопируйте ключ сейчас. После закрытия он больше не отображается." : "Copy the key now. It is shown only once."}</p>
        <label className="block text-sm">{ru ? "Ключ API" : "API key"}
          <input className={`${field} font-mono text-sm`} readOnly value={secret} autoComplete="off" spellCheck={false} onFocus={event => event.target.select()} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primary} onClick={() => {
            void navigator.clipboard.writeText(secret).then(
              () => setMessage(ru ? "Ключ скопирован." : "Key copied."),
              () => setMessage(ru ? "Выделите и скопируйте ключ из поля." : "Select and copy the key from the field."),
            );
          }}>{ru ? "Копировать ключ" : "Copy key"}</button>
          <button type="button" className={button} onClick={() => { setSecret(undefined); setMessage(""); }}>{ru ? "Готово" : "Done"}</button>
        </div>
      </section>}
      {message && <p className="text-sm" role="status">{message}</p>}
      <section className="glass rounded-xl p-4 sm:p-5">
        <h2 className="text-lg font-semibold">{ru ? "Действующие ключи" : "Active keys"}</h2>
        {failed ? <div className="mt-3 flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm">{ru ? "Не удалось загрузить ключи." : "Could not load keys."}</p>
          <button type="button" className={button} onClick={() => setRefresh(value => value + 1)}>{ru ? "Повторить" : "Retry"}</button>
        </div> : !keys ? <p role="status" className="mt-3 text-sm">{ru ? "Загружаем ключи…" : "Loading keys…"}</p>
          : keys.length === 0 ? <p className="mt-3 text-sm text-ink-soft">{ru ? "Действующих ключей пока нет." : "There are no active keys."}</p>
            : <ul className="mt-2 divide-y divide-rule">
              {keys.map(key => <li key={key.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <p className="break-words font-medium">{key.label}</p>
                  <p className="text-ink-soft">{integrationScopeLabels[key.scope][lang]} · {ru ? "Действует до" : "Expires"} {fmtDateTime(key.expires_at, lang)} UTC</p>
                </div>
                {confirm === key.id ? <div className="flex flex-wrap gap-2">
                  <button type="button" className={button} disabled={busy} onClick={() => void change("PATCH", { id: key.id })}>
                    {ru ? "Подтвердить отзыв" : "Confirm revocation"}
                  </button>
                  <button type="button" className={button} disabled={busy} onClick={() => setConfirm(undefined)}>{ru ? "Отмена" : "Cancel"}</button>
                </div> : <button type="button" className={button} disabled={busy} onClick={() => setConfirm(key.id)}>
                  {ru ? "Отозвать" : "Revoke"}
                </button>}
              </li>)}
            </ul>}
      </section>
    </div>
    <section className="glass min-w-0 space-y-3 rounded-xl p-4 text-sm sm:p-5">
      <h2 className="text-lg font-semibold">{ru ? "Запросы API" : "API requests"}</h2>
      <p>{ru ? "Передайте ключ в заголовке запроса." : "Send the key in the request header."}</p>
      <pre className="whitespace-pre-wrap break-all rounded-lg border border-rule bg-paper p-3 text-xs">Authorization: Bearer {"<API_KEY>"}</pre>
      <div className="space-y-1 border-t border-rule pt-3">
        <Link className="inline-block text-brand underline" href={href("/risk-reports", lang)}>{ru ? "Отчёты о риске" : "Risk reports"}</Link>
        <p className="break-all font-mono">GET /api/v1/reports/{"{snapshotId}"}</p>
        <p className="text-ink-soft">{ru ? "Балл, факторы, охват и транзакции." : "Score, risk factors, coverage and transactions."}</p>
      </div>
      <div className="space-y-1 border-t border-rule pt-3">
        <Link className="inline-block text-brand underline" href={href("/analysis/history?kind=transaction", lang)}>{ru ? "Анализы транзакций" : "Transaction analyses"}</Link>
        <p className="break-all font-mono">GET /api/v1/transactions/{"{snapshotId}"}</p>
        <p className="text-ink-soft">{ru ? "Откройте сохранённый анализ, чтобы выбрать перевод и скопировать путь запроса."
          : "Open a saved analysis to select a transfer and copy its API path."}</p>
      </div>
      <div className="space-y-1 border-t border-rule pt-3">
        <p className="font-medium">{ru ? "Запуск проверки перевода" : "Run a transfer check"}</p>
        <p className="break-all font-mono">POST /api/v1/transactions</p>
        <p className="text-ink-soft">{ru ? "Передайте сеть, хеш, актив и получателя. Для повтора используйте тот же Idempotency-Key."
          : "Send the network, hash, asset and recipient. Reuse the same Idempotency-Key for retries."}</p>
      </div>
    </section>
  </div>;
}
