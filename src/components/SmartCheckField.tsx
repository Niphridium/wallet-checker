"use client";

import { createContext, useContext, useId, useRef, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleAlert, ClipboardPaste } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field, Textarea } from "@/components/ui/Field";
import { Badge } from "@/components/ui/Badge";
import { Switch } from "@/components/ui/Switch";
import { caseCheckError, startCaseCheck, type PendingCase } from "@/lib/analysis/case-check";
import { recognizeSmartInput, SMART_INPUT_LIMIT, type SmartInput } from "@/lib/analysis/smart-input";
import { validateAddress } from "@/lib/chains/address";
import { getDict, href, type Lang } from "@/lib/i18n";
import { addressErrorText } from "@/lib/i18n/report";
import { useBrowserSession } from "@/lib/storage/use-session";
import { Choice, NETWORK_CHOICES } from "@/programs/graph/Choice";
import { transactionSearchQuery } from "@/lib/transactions/model";
import type { Chain } from "@/lib/risk/types";

type CheckPage = { url?: string; publicKey?: string; initial?: string };
const CheckPageContext = createContext<CheckPage | null>(null);

/**
 * The Check page around its field: the owner's storage, so «Глубокая — создаст кейс» can open a case, and the address from ?address=.
 * Without it (the header of «Сегодня») the field only checks.
 */
export function SmartCheckPage({ children, ...page }: CheckPage & { children: ReactNode }) {
  return <CheckPageContext value={page}>{children}</CheckPageContext>;
}

/** A list from the field waits here for the batch page (never in the address bar); the batch page reads it and clears it once taken. */
let handedList: string[] | undefined;
export const handedCheckList = () => handedList;
export function clearCheckList() {
  handedList = undefined;
}

/**
 * One field for every check (layout 17.12, «Проверка»): an address opens its report, a 64-hex hash the transaction analysis,
 * several addresses the batch check. `header` is the compact field of «Сегодня»: no links and no switch under it.
 */
export function SmartCheckField({ lang, variant = "page" }: { lang: Lang; variant?: "page" | "header" }) {
  const ru = lang === "ru";
  const router = useRouter();
  const page = useContext(CheckPageContext);
  const full = variant === "page";
  const storage = full && page?.url && page.publicKey ? page : undefined;
  const session = useBrowserSession(storage?.url, storage?.publicKey);
  const id = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(page?.initial ?? "");
  const [network, setNetwork] = useState<Chain>("tron");
  const [deep, setDeep] = useState(false);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The next page opens as a transition: the button waits until it is there, and a page kept for «Назад» comes back ready.
  const [navigating, startNavigation] = useTransition();
  const working = busy || navigating;
  const [caseUrl, setCaseUrl] = useState("");
  const pending = useRef<PendingCase | null>(null);
  const input = recognizeSmartInput(text);

  function fail(message: string) {
    setError(message);
    area.current?.focus();
  }

  function open(url: string) {
    startNavigation(() => router.push(url));
  }

  async function check() {
    if (working) return;
    setError("");
    setBusy(true);
    try {
      const problem = await route();
      if (problem) fail(problem);
    } finally {
      setBusy(false);
    }
  }

  /** Opens what the field holds, or returns why it cannot. */
  async function route(): Promise<string | undefined> {
    if (input.kind === "empty") return ru ? "Введите адрес, хеш транзакции или несколько адресов." : "Enter an address, a transaction hash or several addresses.";
    if (deep && input.kind !== "address") return ru
      ? "Глубокая проверка — для одного адреса. Оставьте один адрес или выключите её." : "A deep check takes one address. Keep one address or turn it off.";
    if (input.kind === "too_many") return ru
      ? `Адресов — ${input.count}. За раз проверяем до 50: разделите список.` : `That is ${input.count} addresses. Up to 50 are checked at once: split the list.`;
    if (input.kind === "unknown") return unknownText(input.entry, lang);
    if (input.kind === "hash") {
      open(href(`/analysis/transaction?${transactionSearchQuery(network, input.hash)}`, lang));
      return;
    }
    if (input.kind === "list") {
      handedList = input.addresses;
      open(href("/analysis/batch", lang));
      return;
    }
    const wallet = await validateAddress(input.address);
    if (!wallet.ok) return addressErrorText(wallet, lang);
    if (!deep) {
      open(href(`/report/${encodeURIComponent(wallet.address)}`, lang));
      return;
    }
    if (!session) return ru ? "Войдите, чтобы создать кейс." : "Sign in to create a case.";
    try {
      const caseId = await startCaseCheck(pending, {
        token: session.access_token, userId: session.user.id, lang, chain: wallet.chain, addresses: [wallet.address], notes: notes.trim(), trace: false,
        onCase: created => setCaseUrl(href(`/cases/${created}`, lang)),
      });
      open(`${href(`/cases/${caseId}`, lang)}#deep-check`);
    } catch (failure) {
      return caseCheckError(failure, lang);
    }
  }

  async function paste() {
    try {
      setText((await navigator.clipboard.readText()).trim().slice(0, SMART_INPUT_LIMIT));
      setError("");
      area.current?.focus();
    } catch {
      fail(getDict(lang).form.clipboardDenied);
    }
  }

  const label = ru ? "Адрес, хеш транзакции или несколько адресов" : "Address, transaction hash or several addresses";
  const field = <textarea ref={area} id={id} name="query" rows={1} value={text} maxLength={SMART_INPUT_LIMIT}
    placeholder={full ? (ru ? "Адрес, хеш или список адресов" : "Address, hash or address list") : (ru ? "Адрес или хеш транзакции" : "Address or transaction hash")}
    aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}
    autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} enterKeyHint="go"
    onChange={event => { setText(event.target.value); if (error) setError(""); }}
    onKeyDown={event => {
      // Enter checks, Shift+Enter starts a new line of a list.
      if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
      event.preventDefault();
      void check();
    }}
    className={`block max-h-60 w-full resize-none rounded-field border border-control bg-surface pl-4 font-mono text-base leading-6 text-ink field-sizing-content `
      // 16 px под палец: мельче iOS увеличивает страницу при касании поля.
      + `transition-colors duration-150 placeholder:text-sm placeholder:leading-6 placeholder:text-ink-mute hover:border-ink-soft aria-invalid:border-danger-text pointer-fine:text-sm `
      + (full ? "min-h-14 py-3.75 pr-14" : "min-h-14 py-3.75 pr-34 sm:min-h-10 sm:py-1.75 sm:pr-4 sm:pointer-coarse:min-h-11 sm:pointer-coarse:py-2.25")} />;
  const word = ru ? "Проверить" : "Check";
  // In the header the button sits inside the field on a phone, so it stays as narrow as its word: no wider loading label there.
  const submit = full
    ? <Button type="submit" variant="primary" loading={working} loadingLabel={ru ? "Проверяем…" : "Checking…"} className="w-full px-6.5">{word}</Button>
    : <Button type="submit" variant="primary" disabled={working} className="max-sm:tap max-sm:px-4.5">{word}</Button>;

  return <form noValidate className="min-w-0" onSubmit={event => { event.preventDefault(); void check(); }}>
    <label htmlFor={id} className="sr-only">{label}</label>
    {/* Phone: field, what it understood (a hash asks for its network), then the button; wider: the button beside the field. */}
    <div className={`relative grid gap-x-2 gap-y-3 sm:items-start ${full ? "sm:grid-cols-[minmax(0,1fr)_auto]" : "sm:grid-cols-[minmax(0,26.25rem)_auto]"}`}>
      {full ? <div className="relative min-w-0">
        {field}
        <span className="absolute top-0 right-1.5 flex h-14 items-center">
          <Button variant="quiet" size="icon" aria-label={ru ? "Вставить из буфера" : "Paste from clipboard"} onClick={() => void paste()}
            icon={<ClipboardPaste aria-hidden className="size-5 text-ink-soft" />} />
        </span>
      </div> : <div className="relative min-w-0">{field}</div>}
      <div className={full ? "flex h-14 max-sm:order-last" : "flex max-sm:absolute max-sm:top-1.5 max-sm:right-1.5"}>
        {submit}
      </div>
      <Recognized input={input} lang={lang} network={network} onNetwork={setNetwork} deep={deep} />
    </div>
    {error && <p id={`${id}-error`} role="alert" className="mt-2 flex items-start gap-2 text-sm text-danger-text">
      <span className="flex h-5 shrink-0 items-center"><CircleAlert aria-hidden className="size-4" /></span>{error}
    </p>}
    {full && <>
      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1">
        <Link className="link inline-flex tap items-center text-sm font-medium" href={href("/analysis/trace", lang)}>{ru ? "Связь двух адресов" : "Link between two addresses"}</Link>
        <Link className="link inline-flex tap items-center text-sm font-medium" href={href("/analysis/sanctions", lang)}>{ru ? "Только списки и метки" : "Lists and labels only"}</Link>
        {storage && <span className="inline-flex flex-wrap items-center gap-x-3">
          <Switch checked={deep} disabled={!session} onChange={setDeep}>{ru ? "Глубокая — создаст кейс" : "Deep — opens a case"}</Switch>
          {session === null && <Link className="link inline-flex tap items-center text-sm" href={href("/account", lang)}>{ru ? "Войти" : "Sign in"}</Link>}
        </span>}
      </div>
      {deep && <div className="mt-3 max-w-xl space-y-2">
        <Field label={ru ? "Заметка для кейса" : "Case note"} optionalLabel={ru ? "необязательно" : "optional"}>
          <Textarea className="w-full" value={notes} onChange={event => setNotes(event.target.value)} maxLength={2000} rows={2} />
        </Field>
        <p className="type-small text-ink-soft">{ru
          ? "Результат сохраняется в новом приватном кейсе. На адрес — до 800 переводов USDT-TRC20 или 100 транзакций Bitcoin."
          : "Results are saved in a new private case. Each address is checked for up to 800 USDT-TRC20 transfers or 100 Bitcoin transactions."}</p>
      </div>}
      {caseUrl && <Link className="link mt-2 inline-flex tap items-center text-sm" href={caseUrl}>{ru ? "Открыть кейс" : "Open case"}</Link>}
    </>}
  </form>;
}

/** What the field understood, read out politely while typing; a hash asks for its network here. */
function Recognized({ input, lang, network, onNetwork, deep }: {
  input: SmartInput; lang: Lang; network: Chain; onNetwork: (chain: Chain) => void; deep: boolean;
}) {
  const ru = lang === "ru";
  const name = useId();
  const content = input.kind === "address" ? <>
      <Badge>{ru ? `Адрес ${input.chain === "tron" ? "TRON" : "Bitcoin"}` : `${input.chain === "tron" ? "TRON" : "Bitcoin"} address`}</Badge>
      <span className="type-small text-ink-soft">{deep ? (ru ? "Создадим кейс с глубокой проверкой" : "A case with a deep check will open")
        : (ru ? "Откроем отчёт по адресу" : "The address report will open")}</span>
    </>
    : input.kind === "hash" ? <>
      <Badge>{ru ? "Хеш транзакции" : "Transaction hash"}</Badge>
      <span aria-hidden className="type-small text-ink-soft">{ru ? "Сеть:" : "Network:"}</span>
      <Choice name={name} label={ru ? "Сеть транзакции" : "Transaction network"} value={network} options={NETWORK_CHOICES} onChange={onNetwork} />
    </>
    : input.kind === "list" ? <>
      <Badge>{ru ? `Список · ${count(input.addresses.length, ["адрес", "адреса", "адресов"])}` : `List · ${input.addresses.length} ${input.addresses.length === 1 ? "address" : "addresses"}`}</Badge>
      <span className="type-small text-ink-soft">{(ru ? "Проверим пакетом" : "Checked as a batch")
        + (input.skipped ? (ru ? ` · не адреса, пропустим: ${input.skipped}` : ` · not addresses, skipped: ${input.skipped}`) : "")}</span>
    </> : null;
  return <div role="status" className={content ? "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 sm:col-start-1" : "sr-only"}>{content}</div>;
}

function count(value: number, [one, few, many]: [string, string, string]) {
  const tens = value % 100, units = value % 10;
  return `${value} ${tens > 10 && tens < 20 ? many : units === 1 ? one : units > 1 && units < 5 ? few : many}`;
}

/** Why one entry is neither an address nor a hash: a hash of the wrong length, or what the address check says. */
async function unknownText(entry: string | undefined, lang: Lang) {
  const ru = lang === "ru";
  if (!entry) return ru ? "Не нашли ни адреса TRON или Bitcoin, ни хеша транзакции." : "No TRON or Bitcoin address and no transaction hash found.";
  if (/^(?:0x)?[\da-f]{50,}$/i.test(entry)) return ru ? "Хеш транзакции — 64 знака: цифры и буквы a–f." : "A transaction hash has 64 characters: digits and letters a–f.";
  const wallet = await validateAddress(entry);
  return wallet.ok ? (ru ? "Проверьте адрес: есть лишние знаки." : "Check the address: it has extra characters.") : addressErrorText(wallet, lang);
}
