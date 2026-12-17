"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { caseCheckError, startCaseCheck, type PendingCase } from "@/lib/analysis/case-check";
import { validateAddress } from "@/lib/chains/address";
import { href, type Lang } from "@/lib/i18n";
import { addressErrorText } from "@/lib/i18n/report";
import { useBrowserSession } from "@/lib/storage/use-session";
import { Input, Textarea, Field } from "@/components/ui/Field";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";

/** «Связь двух адресов»: a direct transfer or a path through one intermediary, found by deep checks in a new private case. */
export function NewAnalysisForm({ lang, url, publicKey }: { lang: Lang; url?: string; publicKey?: string }) {
  const router = useRouter();
  const ru = lang === "ru";
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [notes, setNotes] = useState("");
  const session = useBrowserSession(url, publicKey);
  const [error, setError] = useState("");
  const [caseUrl, setCaseUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const pending = useRef<PendingCase | null>(null);

  async function start() {
    if (running.current || !session) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const source = await validateAddress(first);
      if (!source.ok) return setError(addressErrorText(source, lang));
      const target = await validateAddress(second);
      if (!target.ok) return setError(addressErrorText(target, lang));
      if (target.chain !== source.chain || target.address === source.address)
        return setError(ru ? "Введите два разных адреса одной сети." : "Enter two different addresses on the same network.");
      const id = await startCaseCheck(pending, {
        token: session.access_token, userId: session.user.id, lang, chain: source.chain, addresses: [source.address, target.address],
        notes: notes.trim(), trace: true, onCase: created => setCaseUrl(href(`/cases/${created}`, lang)),
      });
      router.push(`${href(`/cases/${id}`, lang)}?trace=1#deep-check`);
    } catch (failure) {
      setError(caseCheckError(failure, lang));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return <Panel>
    <form noValidate onSubmit={event => { event.preventDefault(); void start(); }}>
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="min-w-0"><Field label={ru ? "Отправитель" : "Sender"} required>
            <Input mono className="w-full" value={first} onChange={event => setFirst(event.target.value)}
              autoComplete="off" spellCheck={false} maxLength={100} placeholder="T… / bc1…" />
          </Field></div>
          <div className="min-w-0"><Field label={ru ? "Получатель" : "Recipient"} required>
            <Input mono className="w-full" value={second} onChange={event => setSecond(event.target.value)}
              autoComplete="off" spellCheck={false} maxLength={100} placeholder="T… / bc1…" />
          </Field></div>
        </div>
        <Field label={ru ? "Заметка для кейса" : "Case note"} optionalLabel={ru ? "необязательно" : "optional"}>
          <Textarea className="w-full" value={notes} onChange={event => setNotes(event.target.value)} maxLength={2000} rows={2} />
        </Field>
        <p className="type-small border-t border-rule pt-4 text-ink-soft">{ru
          ? "Ищем по транзакциям блокчейна. Результат сохраняется в новом приватном кейсе: на адрес — до 800 переводов USDT-TRC20 или 100 транзакций Bitcoin."
          : "We search blockchain transactions. Results are saved in a new private case: up to 800 USDT-TRC20 transfers or 100 Bitcoin transactions per address."}</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="submit" variant="primary" disabled={!session} loading={busy} loadingLabel={ru ? "Ищем…" : "Searching…"}>{ru ? "Найти связь" : "Find link"}</Button>
          {!session && <p className="text-sm text-ink-soft">{!url || !publicKey
            ? (ru ? "Хранилище кейсов не подключено." : "Case storage is not connected.")
            : session === undefined ? (ru ? "Проверяем вход…" : "Checking your session…")
              : <Link className="link" href={href("/account", lang)}>{ru ? "Войдите, чтобы сохранить результат в кейсе" : "Sign in to save the result in a case"}</Link>}</p>}
        </div>
      </fieldset>
      {error && <div className="mt-4"><Notice kind="error" live>{error}</Notice></div>}
      {caseUrl && <Link className="link mt-3 inline-flex min-h-11 items-center text-sm" href={caseUrl}>{ru ? "Открыть кейс" : "Open case"}</Link>}
    </form>
  </Panel>;
}
