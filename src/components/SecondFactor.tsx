"use client";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { setCodePrompt } from "@/lib/api/client";
import { sessionStep } from "@/lib/auth/second-factor";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { BRAND } from "@/lib/site/config";
import { browserStorage } from "@/lib/storage/browser";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";


/** Checks an app code against the given authenticator, or against each one of the account; the new session's token. */
async function verifyCode(db: SupabaseClient, code: string, factorId?: string): Promise<{ token: string } | { error: "wrong" | "unavailable" }> {
  let factors = factorId ? [factorId] : [];
  if (!factorId) {
    const { data, error } = await db.auth.mfa.listFactors();
    if (error) return { error: "unavailable" };
    factors = data.totp.map(factor => factor.id);
  }
  for (const id of factors) {
    const { data, error } = await db.auth.mfa.challengeAndVerify({ factorId: id, code });
    if (!error) return { token: data.access_token };
    if (error.code !== "mfa_verification_failed") return { error: "unavailable" };
  }
  return { error: factors.length ? "wrong" : "unavailable" };
}

function CodeForm({ db, lang, factorId, onDone }: { db: SupabaseClient; lang: Lang; factorId?: string; onDone: (token: string) => void }) {
  const ru = lang === "ru";
  const input = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const digits = code.replace(/\s/g, "");
    if (!/^\d{6}$/.test(digits)) {
      setError(ru ? "Введите 6 цифр из приложения." : "Enter the 6 digits from the app.");
      input.current?.focus();
      return;
    }
    setBusy(true);
    setError("");
    const result = await verifyCode(db, digits, factorId);
    setBusy(false);
    if ("token" in result) {
      setCode("");
      onDone(result.token);
      return;
    }
    setError(result.error === "wrong" ? (ru ? "Код не подошёл. Введите код, который приложение показывает сейчас." : "The code did not match. Enter the code the app shows now.")
      : (ru ? "Не удалось проверить код. Повторите через минуту." : "Could not check the code. Try again in a minute."));
    input.current?.focus();
  }
  return <form noValidate onSubmit={submit} className="space-y-4">
    <Field label={ru ? "Код из приложения" : "Code from the app"} hint={ru ? "6 цифр из приложения-аутентификатора" : "6 digits from your authenticator app"}
      error={error || undefined} required>
      <Input ref={input} value={code} onChange={event => setCode(event.target.value)} inputMode="numeric" autoComplete="one-time-code"
        maxLength={7} mono className="w-40" />
    </Field>
    <Button type="submit" variant="primary" loading={busy} loadingLabel={ru ? "Проверяем…" : "Checking…"}>{ru ? "Подтвердить код" : "Confirm code"}</Button>
  </form>;
}

/** A new authenticator: QR code and key from Supabase, then the first code from the app makes it a factor. */
function EnrolForm({ db, lang, onDone }: { db: SupabaseClient; lang: Lang; onDone: (token: string) => void }) {
  const ru = lang === "ru";
  const [factor, setFactor] = useState<{ id: string; qr: string; secret: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function start() {
    setBusy(true);
    setError("");
    const name = `${BRAND.name.en} ${new Date().toISOString().slice(0, 19).replace("T", " ")}`;
    const { data, error } = await db.auth.mfa.enroll({ factorType: "totp", issuer: BRAND.name.en, friendlyName: name });
    setBusy(false);
    if (error) setError(ru ? "Не удалось создать ключ. Повторите через минуту." : "Could not create the key. Try again in a minute.");
    else setFactor({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  }
  if (!factor) return <div className="space-y-3">
    {error && <Notice kind="error" live>{error}</Notice>}
    <Button variant="primary" loading={busy} loadingLabel={ru ? "Создаём ключ…" : "Creating the key…"} onClick={() => void start()}>
      {ru ? "Показать QR-код" : "Show the QR code"}
    </Button>
  </div>;
  return <div className="space-y-4">
    <p>{ru ? "Отсканируйте код приложением-аутентификатором и введите 6 цифр, которые оно покажет." : "Scan the code with your authenticator app and enter the 6 digits it shows."}</p>
    <Image src={factor.qr} alt={ru ? "QR-код для приложения-аутентификатора" : "QR code for the authenticator app"} width={192} height={192} unoptimized
      className="rounded border border-rule bg-surface p-2" />
    <p className="text-sm text-ink-soft">{ru ? "Нельзя отсканировать — введите ключ вручную:" : "Cannot scan? Enter the key by hand:"}{" "}
      <code translate="no" className="break-all font-mono text-ink">{factor.secret}</code></p>
    <CodeForm db={db} lang={lang} factorId={factor.id} onDone={onDone} />
  </div>;
}

/**
 * Every workspace page needs the app code (00-security.md, C-05). A session with only the password, or with a code older
 * than 12 hours, sees the code step; one without any authenticator adds the first one. An import or a file download
 * refused for an older code opens the code window and runs again once. Without a session every page renders as before:
 * the public report stays open to everyone. The gate reads no address data, so every page keeps its prerendered shell;
 * without Supabase settings it renders the same markup, so a shell built without them matches the page served with them.
 */
export function SecondFactorGate({ url, publicKey, lang, children }: { url?: string; publicKey?: string; lang: Lang; children: ReactNode }) {
  const ru = lang === "ru";
  const db = url && publicKey ? browserStorage(url, publicKey) : undefined;
  // The page renders first, also on the server; a session that needs the code replaces it as soon as it is read.
  const [step, setStep] = useState<"page" | "code" | "enrol">("page");
  const [asking, setAsking] = useState(false);
  const [changed, setChanged] = useState(false);
  const waiting = useRef<((token: string | null) => void)[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);

  const settle = useCallback((token: string | null) => {
    for (const resolve of waiting.current.splice(0)) resolve(token);
    setAsking(false);
  }, []);
  /**
   * The authenticators are read from Supabase, not from the stored session: a session saved before the first
   * authenticator was added elsewhere must ask for its code, not for a new one. `refused`: the server has just asked
   * for the code, so the page is not shown even if the browser's clock disagrees.
   */
  const check = useCallback(async (refused: boolean) => {
    if (!db) return;
    const { data: { session } } = await db.auth.getSession();
    if (!session) return setStep("page");
    const { data } = await db.auth.mfa.getAuthenticatorAssuranceLevel(session.access_token);
    const next = data ? sessionStep(data, Math.floor(Date.now() / 1000)) : "code";
    setStep(refused && next === "page" ? "code" : next);
  }, [db]);

  useEffect(() => {
    if (!db) return;
    const { data } = db.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        setStep("page");
        settle(null);
      } else setTimeout(() => void check(false)); // supabase-js must not be called from inside its own auth callback.
    });
    return () => data.subscription.unsubscribe();
  }, [db, settle, check]);

  useEffect(() => {
    if (!db) return;
    setCodePrompt(refusal => {
      if (refusal === "factor_changed") {
        setChanged(true);
        return Promise.resolve(null);
      }
      if (refusal === "second_factor") void check(true);
      else setAsking(true);
      return new Promise(resolve => waiting.current.push(resolve));
    });
    return () => setCodePrompt(undefined);
  }, [db, check]);

  const gated = step !== "page";
  const windowOpen = (asking && !gated) || changed;
  useEffect(() => {
    const element = dialog.current;
    if (windowOpen && element && !element.open) element.showModal();
    if (!windowOpen && element?.open) element.close();
  }, [windowOpen]);

  function close() {
    setChanged(false);
    settle(null);
  }

  const codeWindow = <dialog ref={dialog} onClose={close} aria-labelledby="code-window-title"
    className="fixed inset-0 m-auto max-h-[90dvh] w-[min(28rem,94vw)] overflow-y-auto overscroll-contain rounded-md border border-rule bg-surface p-5 text-ink backdrop:bg-black/65">
    <h2 id="code-window-title" className="type-h3 mb-3">{changed ? (ru ? "Список аутентификаторов изменился" : "The authenticators changed")
      : (ru ? "Введите код из приложения" : "Enter the code from the app")}</h2>
    {changed ? <div className="space-y-4">
      <p>{ru ? "Рабочее место остановлено: добавлен аутентификатор не из закреплённого списка или пропал закреплённый."
        : "The workspace is stopped: an authenticator outside the pinned list was added, or a pinned one is gone."}</p>
      <div className="flex flex-wrap gap-3">
        <ButtonLink href={`${href("/account", lang)}#second-factor`} variant="primary" onClick={close}>{ru ? "Открыть аутентификаторы" : "Open authenticators"}</ButtonLink>
        <Button onClick={close}>{ru ? "Закрыть" : "Close"}</Button>
      </div>
    </div> : asking && db && <div className="space-y-4">
      <p className="text-ink-soft">{ru ? "Импорт и скачивание файла требуют кода, введённого не раньше чем 15 минут назад."
        : "Imports and file downloads need a code entered within the last 15 minutes."}</p>
      <CodeForm db={db} lang={lang} onDone={settle} />
      <Button variant="quiet" onClick={close}>{ru ? "Отменить" : "Cancel"}</Button>
    </div>}
  </dialog>;

  if (!gated || !db) return <>{children}{codeWindow}</>;
  return <main className="mx-auto w-full max-w-md flex-1 px-4 py-6 sm:py-8">
    <Panel as="section" title={step === "code" ? (ru ? "Вход с кодом" : "Sign-in code") : (ru ? "Второй фактор" : "Second factor")} titleId="second-factor-step">
      <div className="space-y-4">
        <p className="text-ink-soft">{step === "code"
          ? (ru ? "Пароль принят. Откройте приложение-аутентификатор и введите код." : "Password accepted. Open your authenticator app and enter the code.")
          : (ru ? "Пароля мало: вход в рабочее место требует кода из приложения-аутентификатора. Добавьте приложение, чтобы продолжить."
            : "A password is not enough: the workspace needs a code from an authenticator app. Add the app to continue.")}</p>
        {step === "code" ? <CodeForm db={db} lang={lang} onDone={settle} /> : <EnrolForm db={db} lang={lang} onDone={settle} />}
        <Button variant="quiet" onClick={() => void db.auth.signOut()}>{ru ? "Выйти" : "Sign out"}</Button>
      </div>
    </Panel>
  </main>;
}

/** Account page: the authenticators of the account against the pinned list (C-36), and a backup authenticator. */
export function AccountFactors({ url, publicKey, lang }: { url: string; publicKey: string; lang: Lang }) {
  const ru = lang === "ru";
  const db = browserStorage(url, publicKey);
  const [user, setUser] = useState<User | null>();
  const [adding, setAdding] = useState(false);
  const [status, setStatus] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    void db.auth.getUser().then(({ data }) => { if (active) setUser(data.user); });
    return () => { active = false; };
  }, [db, revision]);
  if (!user) return null;
  const verified = (user.factors ?? []).filter(factor => factor.status === "verified");
  const pinned: unknown[] = Array.isArray(user.app_metadata.factors) ? user.app_metadata.factors : [];
  const missing = pinned.filter(id => !verified.some(factor => factor.id === id));
  const changed = !verified.length || missing.length > 0 || verified.some(factor => !pinned.includes(factor.id));
  // A stolen session can add an authenticator too (T-31): the owner pins only the ones they added themselves.
  const notYours = ru
    ? "Если в списке есть аутентификатор, который вы не добавляли сами, не закрепляйте: удалите его в Supabase (Authentication → Users → ваша учётная запись → MFA factors), выйдите на всех устройствах (кнопка «Выйти» завершает все сессии), смените пароль и только потом закрепите."
    : "If the list has an authenticator you did not add yourself, do not pin: remove it in Supabase (Authentication → Users → your account → MFA factors), sign out everywhere (Sign out ends every session), change the password, and only then pin.";
  return <Panel as="section" title={ru ? "Второй фактор" : "Second factor"} titleId="second-factor">
    <div className="space-y-4">
      {changed && <Notice kind="warn" title={ru ? "Не совпадает с закреплённым списком" : "Differs from the pinned list"}>
        {ru ? "Рабочее место остановлено, пока список не закреплён снова скриптом pin-factors с номерами всех аутентификаторов. "
          : "The workspace stays stopped until the list is pinned again with the pin-factors script and the IDs of all authenticators. "}
        {notYours}
      </Notice>}
      <ul className="divide-y divide-rule">
        {verified.map(factor => <li key={factor.id} className="py-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span translate="no">{factor.friendly_name || (ru ? "Без названия" : "No name")}</span>
            <span className="text-sm text-ink-soft">{fmtDateTime(factor.created_at, lang)} UTC · {pinned.includes(factor.id)
              ? (ru ? "закреплён" : "pinned") : (ru ? "не закреплён" : "not pinned")}</span>
          </div>
          <p className="break-all text-sm text-ink-soft">{ru ? "Номер" : "ID"} <code translate="no" className="font-mono text-ink">{factor.id}</code></p>
        </li>)}
        {missing.map(id => <li key={String(id)} className="py-2 text-sm text-warn-text">
          {ru ? "Закреплённого аутентификатора больше нет" : "A pinned authenticator is gone"} · <code translate="no">{String(id)}</code>
        </li>)}
      </ul>
      {adding ? <EnrolForm db={db} lang={lang} onDone={() => {
        setAdding(false);
        setStatus(`${ru ? "Аутентификатор добавлен, его номер — в списке выше. Закрепите список скриптом pin-factors с номерами всех аутентификаторов."
          : "Authenticator added; its ID is in the list above. Pin the list with the pin-factors script and the IDs of all authenticators."} ${notYours}`);
        setRevision(value => value + 1);
      }} /> : <Button onClick={() => { setStatus(""); setAdding(true); }}>{ru ? "Добавить запасной аутентификатор" : "Add a backup authenticator"}</Button>}
      <p aria-live="polite" className="text-sm">{status}</p>
    </div>
  </Panel>;
}
