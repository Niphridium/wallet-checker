"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { RiskBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { Disclosure } from "@/components/ui/Disclosure";
import { EmptyState, SignInPrompt } from "@/components/ui/EmptyState";
import { Field, Input } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { taskPath } from "@/core/tasks/model";
import { ownerFetch } from "@/lib/api/client";
import { chainLabel } from "@/lib/chains/chain";
import { fmtDate, href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { failureText } from "./failure";
import { radarComparison, riseDays, type RadarWallet } from "./history";
import { monitorActionError, monitorAddressPath, walletName } from "./model";
import { RiseRules } from "./RadarCard";

/**
 * Радар → «Адреса» (05-app.md §е, wave R2): 30 bars of rises by day (a bar with rises filters the table, `?day=`), the radar
 * addresses sorted by their rise over 24 hours, 7 and 30 days, and the form to add one. A row opens the address card, where
 * «почему вырос» comes first and the actions of the address are.
 */
const PERIODS = [{ days: 1, ru: "24 часа", en: "24 hours" }, { days: 7, ru: "7 дней", en: "7 days" }, { days: 30, ru: "30 дней", en: "30 days" }] as const;
const rank = (value: number | undefined) => value ?? -Infinity;
const signed = (value: number) => value > 0 ? `+${value}` : value < 0 ? `−${-value}` : "0";

export function RadarAddresses({ url, publicKey, lang, day, focusAddress }: { url: string; publicKey: string; lang: Lang; day?: string; focusAddress?: string }) {
  const session = useBrowserSession(url, publicKey);
  const ru = lang === "ru";
  if (session === undefined) return <p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) return <SignInPrompt lang={lang} next={focusAddress ? monitorAddressPath(focusAddress) : "/radar"} what={ru ? "Радар" : "Radar"} />;
  return <Addresses key={session.user.id} token={session.access_token} lang={lang} day={day} focusAddress={focusAddress} />;
}

function Addresses({ token, lang, day, focusAddress }: { token: string; lang: Lang; day?: string; focusAddress?: string }) {
  const ru = lang === "ru";
  const router = useRouter();
  const [loaded, setLoaded] = useState<{ wallets: RadarWallet[]; at: number }>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [address, setAddress] = useState(focusAddress ?? "");
  const [label, setLabel] = useState("");
  const [adding, setAdding] = useState(false);
  const [refused, setRefused] = useState("");
  const [said, setSaid] = useState<{ kind: "info" | "error"; text: string }>();
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    ownerFetch("/api/monitoring", token, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const { wallets } = await response.json() as { wallets: RadarWallet[] };
        if (controller.signal.aborted) return;
        // The way in from a graph or a sign-in (`?address=`): an address already on the radar opens its card.
        const known = focusAddress && wallets.find(wallet => wallet.address === focusAddress);
        if (known) router.replace(href(`/radar?wallet=${known.id}`, lang));
        setLoaded({ wallets, at: Date.now() });
        setFailed(false);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [token, revision, focusAddress, lang, router]);

  async function add(event: FormEvent) {
    event.preventDefault();
    setAdding(true);
    setRefused("");
    setSaid(undefined);
    let error = "";
    try {
      const response = await ownerFetch("/api/monitoring", token, { method: "POST", json: { action: "add", address, label } });
      const answer = await response.json().catch(() => ({}));
      if (response.ok) {
        setAddress("");
        setLabel("");
        setSaid({ kind: "info", text: ru ? "Адрес на радаре: первый отчёт сохранён, дальше проверяем раз в сутки." : "The address is on the radar: its first report is saved, and it is checked once a day." });
        setRevision(value => value + 1);
      } else error = answer.error === "provider_error" && answer.reason ? failureText(answer.reason, ru, true) : monitorActionError(answer.error ?? "", ru);
    } catch {
      error = monitorActionError("", ru);
    } finally {
      setAdding(false);
    }
    // The answer stands next to the address field, and the field takes the focus.
    if (error) { setRefused(error); field.current?.focus(); }
  }

  if (!loaded) return <div aria-live="polite">{failed
    ? <Notice kind="error" title={ru ? "Радар не загрузился" : "The radar did not load"}
      action={<Button size="sm" onClick={() => { setFailed(false); setRevision(value => value + 1); }}>{ru ? "Повторить" : "Retry"}</Button>}>
      {ru ? "Адреса на радаре не изменились. Повторите загрузку." : "Your radar addresses are unchanged. Try loading again."}</Notice>
    : <p className="text-ink-soft">{ru ? "Загружаем радар…" : "Loading the radar…"}</p>}</div>;

  const { wallets, at } = loaded;
  const active = wallets.filter(wallet => wallet.active).length;
  const bars = riseDays(wallets, at);
  const chosen = day ? bars.find(bar => bar.day === day) : undefined;
  const rows = wallets.filter(wallet => !day || chosen?.wallets.includes(wallet.id))
    .map(wallet => ({ wallet, deltas: PERIODS.map(period => radarComparison(wallet, period.days).delta) }))
    .sort((a, b) => rank(b.deltas[0]) - rank(a.deltas[0]) || rank(b.deltas[1]) - rank(a.deltas[1]) || rank(b.deltas[2]) - rank(a.deltas[2])
      || walletName(a.wallet).localeCompare(walletName(b.wallet)));
  const focused = Boolean(focusAddress) && !wallets.some(wallet => wallet.address === focusAddress);
  const form = active >= 5
    ? <div id="radar-add" className="scroll-mt-24"><Notice kind="info" title={ru ? "Добавить адрес" : "Add an address"}>
      {ru ? "Активных адресов уже 5 — это предел радара. Приостановите или снимите один в его карточке, чтобы добавить новый."
        : "There are already 5 active addresses, the radar's limit. Pause or remove one on its card to add another."}</Notice></div>
    : <form id="radar-add" className="scroll-mt-24 space-y-4 rounded-md border border-rule bg-surface p-5" onSubmit={add}>
      <h2 className="type-h3">{ru ? "Добавить адрес" : "Add an address"}</h2>
      <p className="text-sm text-ink-soft">{ru ? "Сразу проверим адрес и сохраним первый отчёт; дальше — раз в сутки. Сигнал придёт во «Входящие», только если риск вырастет."
        : "We check the address now and save its first report, then once a day. A signal reaches the inbox only if the risk rises."}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={ru ? "Адрес TRON или Bitcoin" : "TRON or Bitcoin address"} error={refused || undefined}>
          <Input ref={field} mono required name="address" maxLength={100} autoComplete="off" spellCheck={false} value={address}
            onChange={event => { setAddress(event.target.value); setRefused(""); }} />
        </Field>
        <Field label={ru ? "Подпись" : "Label"} optionalLabel={ru ? "необязательно" : "optional"}>
          <Input name="label" maxLength={60} autoComplete="off" value={label} onChange={event => setLabel(event.target.value)} />
        </Field>
      </div>
      <Button type="submit" loading={adding} loadingLabel={ru ? "Проверяем и добавляем…" : "Checking and adding…"}>{ru ? "Добавить в радар" : "Add to the radar"}</Button>
    </form>;

  return <div className="space-y-8">
    <div aria-live="polite" className="empty:hidden">{said && <Notice kind={said.kind}>{said.text}</Notice>}</div>
    {focused && form}
    {wallets.length > 0 && <RiseBars bars={bars} day={day} lang={lang} />}
    <section aria-labelledby="radar-addresses" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="radar-addresses" className="type-h2">{ru ? "Адреса на радаре" : "Radar addresses"}</h2>
        <p className="text-sm text-ink-soft tabular-nums">{ru ? `Активных: ${active} из 5` : `Active: ${active} of 5`}</p>
      </div>
      {day && <p className="flex flex-wrap items-center gap-x-4 text-sm">
        <span>{ru ? "Рост за" : "Rises on"} {fmtDate(Date.parse(day), lang)}: {ru ? "адресов" : "addresses"} {chosen?.wallets.length ?? 0}</span>
        <Link className="link inline-flex min-h-11 items-center" href={href("/radar", lang)} scroll={false}>{ru ? "Все дни" : "All days"}</Link></p>}
      <DataTable caption={ru ? "Рост риска адресов на радаре" : "Risk rise of the radar addresses"} rows={rows} rowKey={row => row.wallet.id}
        empty={wallets.length ? <EmptyState title={ru ? "В этот день роста не было" : "No rise on this day"}
          text={ru ? "Выберите другой столбец или покажите все дни." : "Choose another bar or show all days."} />
          : <EmptyState title={ru ? "На радаре нет адресов" : "No addresses on the radar"}
            text={ru ? "Добавьте адрес TRON или Bitcoin ниже: раз в сутки проверим его и пришлём сигнал во «Входящие», если риск вырастет."
              : "Add a TRON or Bitcoin address below: we check it once a day and send a signal to the inbox if its risk rises."} />}
        columns={[
          { key: "address", header: ru ? "Адрес" : "Address", primary: true, render: ({ wallet }) => <span className="flex min-w-0 flex-col items-start">
            <Link className="link -my-3 inline-flex min-h-11 min-w-0 items-center font-medium" href={href(`/radar?wallet=${wallet.id}`, lang)}>
              <span translate={wallet.label ? undefined : "no"} className={wallet.label ? "break-words" : "break-all font-mono"}>{walletName(wallet)}</span></Link>
            <span className="text-sm font-normal text-ink-soft">{[chainLabel(wallet.chain), !wallet.active && (ru ? "на паузе" : "paused"),
              wallet.last_error && (ru ? "проверка не завершилась" : "check incomplete")].filter(Boolean).join(" · ")}</span>
          </span> },
          { key: "risk", header: ru ? "Риск" : "Risk", render: ({ wallet }) => wallet.level && wallet.score !== null
            ? <span className="inline-flex items-center gap-2"><RiskBadge level={wallet.level} lang={lang} size="sm" /><span className="tabular-nums">{wallet.score}</span></span> : "—" },
          ...PERIODS.map((period, index) => ({ key: `d${period.days}`, header: period[lang], align: "right" as const, render: (row: (typeof rows)[number]) => {
            const delta = row.deltas[index];
            return delta === undefined ? <span className="text-ink-mute">—<span className="sr-only">{ru ? " нет сравнимого отчёта" : " no comparable report"}</span></span>
              : <span className={delta > 0 ? "font-semibold text-danger-text" : undefined}>{signed(delta)}</span>;
          } })),
          { key: "signals", header: ru ? "Сигналы" : "Signals", render: ({ wallet }) => wallet.task
            ? <Link className="link -my-3 inline-flex min-h-11 items-center" href={href(taskPath(wallet.task.id, true), lang)}>
              {wallet.task.signal_count} {ru ? "во «Входящих»" : "in the inbox"}<span className="sr-only">: {walletName(wallet)}</span></Link>
            : "—" },
        ]} />
    </section>
    {!focused && form}
    <Disclosure tone="panel" summary={ru ? "Как считается рост" : "How a rise is counted"}><RiseRules lang={lang} /></Disclosure>
  </div>;
}

/** The last 30 days, oldest first: a bar counts the addresses whose score rose that day; a bar with rises shows them in the table. */
function RiseBars({ bars, day, lang }: { bars: { day: string; wallets: string[] }[]; day?: string; lang: Lang }) {
  const ru = lang === "ru";
  const top = Math.max(...bars.map(bar => bar.wallets.length));
  const date = (value: string) => fmtDate(Date.parse(value), lang);
  return <section aria-labelledby="radar-days" className="space-y-3">
    <h2 id="radar-days" className="type-h3">{ru ? "Рост по дням" : "Rises by day"}</h2>
    {top ? <>
      <p className="text-sm text-ink-soft">{ru ? "Сколько адресов получили балл выше прежнего, за 30 дней. Столбец показывает эти адреса в таблице."
        : "How many addresses got a higher score, over 30 days. A bar shows those addresses in the table."}</p>
      {/* The newest days stand on the right; on a phone the strip and its dates scroll and open at the right end. */}
      <div dir="rtl" className="overflow-x-auto">
        <div dir="ltr" className="min-w-max space-y-2 sm:min-w-0">
          <ol className="flex h-28 items-end gap-1 border-b border-rule">
            {bars.map(bar => {
              const count = bar.wallets.length;
              const picked = bar.day === day;
              const column = <span aria-hidden className={`block w-full rounded-t-sm ${picked ? "bg-accent" : "bg-brand"}`} style={{ height: `${count / top * 100}%` }} />;
              return count ? <li key={bar.day} className="flex h-full w-11 shrink-0 sm:w-auto sm:flex-1">
                <Link className="flex h-full w-full items-end rounded-t-sm hover:bg-surface-2" href={href(picked ? "/radar" : `/radar?day=${bar.day}`, lang)} scroll={false}
                  aria-current={picked ? "true" : undefined} aria-label={`${date(bar.day)}: ${ru ? "адресов с ростом" : "addresses with a rise"} ${count}`}>{column}</Link>
              </li> : <li key={bar.day} aria-hidden className="h-full w-11 shrink-0 sm:w-auto sm:flex-1" />;
            })}
          </ol>
          <p className="flex justify-between text-sm text-ink-soft"><span>{date(bars[0].day)}</span><span>{date(bars[bars.length - 1].day)}</span></p>
        </div>
      </div>
    </> : <p className="text-sm text-ink-soft">{ru ? "За 30 дней ни один адрес не получил балл выше прежнего." : "No address got a higher score in 30 days."}</p>}
  </section>;
}
