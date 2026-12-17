"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, ChevronRight, Inbox, Pause, ShieldAlert } from "lucide-react";
import { RiskBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { Disclosure } from "@/components/ui/Disclosure";
import { EmptyState, SignInPrompt } from "@/components/ui/EmptyState";
import { Field, Input } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tile, TileGrid } from "@/components/ui/Tile";
import { taskPath } from "@/core/tasks/model";
import { ownerFetch } from "@/lib/api/client";
import { chainLabel } from "@/lib/chains/chain";
import { fmtDate, fmtDateTime, href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { failureText } from "./failure";
import { radarComparison, riseDays, type RadarWallet } from "./history";
import { monitorActionError, monitorAddressPath, walletName, type RadarFilter } from "./model";
import { RadarInspector, RiseRules, riseRule } from "./RadarCard";

/**
 * Радар (раскладка 17.12): плитки-фильтры, список адресов с ростом за 24 часа, 7 и 30 дней, справа инспектор выбранного адреса
 * (`?wallet=`, на телефоне — лист снизу) или форма «Добавить адрес»; ниже — столбцы роста по дням (`?day=`). Плитка «Сигналы»
 * ведёт во «Входящие» с фильтром радара. Сколько адресов на радаре, крупной цифрой не показываем.
 */
type View = { filter?: RadarFilter; day?: string; wallet?: string };
type Row = { wallet: RadarWallet; deltas: (number | undefined)[] };
const PERIODS = [{ days: 1, ru: "24 ч", en: "24 h" }, { days: 7, ru: "7 дн", en: "7 d" }, { days: 30, ru: "30 дн", en: "30 d" }] as const;
const PICK: Record<RadarFilter, (row: Row) => boolean> = {
  rise: row => (row.deltas[1] ?? 0) > 0,
  high: row => row.wallet.level === "high",
  paused: row => !row.wallet.active,
};
const SHOWN: Record<RadarFilter, Record<Lang, string>> = {
  rise: { ru: "риск вырос за 7 дней", en: "risk rose in 7 days" },
  high: { ru: "высокий риск", en: "high risk" },
  paused: { ru: "на паузе", en: "paused" },
};
const rank = (value: number | undefined) => value ?? -Infinity;
/** The radar with this view: the filter of the tiles, the day of the bars and the open address, each kept unless changed. */
const radarPath = (view: View, lang: Lang) => {
  const query = new URLSearchParams(Object.entries(view).filter((entry): entry is [string, string] => Boolean(entry[1])));
  return href(`/radar${query.size ? `?${query}` : ""}`, lang);
};
/** Phone: rows are cards on the page; from 640 px the list is one card with the table. */
const LIST_CARD = "sm:rounded-card sm:border sm:border-rule sm:bg-surface sm:p-6 sm:shadow-card";

export function RadarAddresses({ url, publicKey, lang, view, focusAddress }: { url: string; publicKey: string; lang: Lang; view: View; focusAddress?: string }) {
  const session = useBrowserSession(url, publicKey);
  const ru = lang === "ru";
  if (session === undefined) return <p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) return <SignInPrompt lang={lang} next={focusAddress ? monitorAddressPath(focusAddress) : "/radar"} what={ru ? "Радар" : "Radar"} />;
  return <Addresses key={session.user.id} token={session.access_token} lang={lang} view={view} focusAddress={focusAddress} />;
}

function Addresses({ token, lang, view, focusAddress }: { token: string; lang: Lang; view: View; focusAddress?: string }) {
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
  const opened = useRef(view.wallet);
  const { filter, day, wallet: selected } = view;

  useEffect(() => {
    const controller = new AbortController();
    ownerFetch("/api/monitoring", token, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const { wallets } = await response.json() as { wallets: RadarWallet[] };
        if (controller.signal.aborted) return;
        // The way in from a graph or a sign-in (`?address=`): an address already on the radar opens in the inspector.
        const known = focusAddress && wallets.find(wallet => wallet.address === focusAddress);
        if (known) router.replace(radarPath({ wallet: known.id }, lang), { scroll: false });
        setLoaded({ wallets, at: Date.now() });
        setFailed(false);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [token, revision, focusAddress, lang, router]);

  // The inspector closed: the focus returns to the address that opened it.
  useEffect(() => {
    const before = opened.current;
    opened.current = selected;
    if (before && !selected) document.querySelector<HTMLElement>(`[data-wallet="${before}"]`)?.focus({ preventScroll: true });
  }, [selected]);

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
    : <Skeleton label={ru ? "Загружаем радар…" : "Loading the radar…"} rows={4} />}</div>;

  const { wallets, at } = loaded;
  const active = wallets.filter(wallet => wallet.active).length;
  const all: Row[] = wallets.map(wallet => ({ wallet, deltas: PERIODS.map(period => radarComparison(wallet, period.days).delta) }));
  const bars = riseDays(wallets, at);
  const chosen = day ? bars.find(bar => bar.day === day) : undefined;
  const rows = all.filter(row => (!filter || PICK[filter](row)) && (!day || Boolean(chosen?.wallets.includes(row.wallet.id))))
    .sort((a, b) => rank(b.deltas[0]) - rank(a.deltas[0]) || rank(b.deltas[1]) - rank(a.deltas[1]) || rank(b.deltas[2]) - rank(a.deltas[2])
      || walletName(a.wallet).localeCompare(walletName(b.wallet)));
  const signals = wallets.reduce((sum, wallet) => sum + (wallet.task?.signal_count ?? 0), 0);
  const checked = wallets.map(wallet => wallet.last_checked_at ?? "").sort().at(-1);
  const focused = Boolean(focusAddress) && !wallets.some(wallet => wallet.address === focusAddress);
  const shown = [filter && SHOWN[filter][lang], day && `${ru ? "рост" : "rise on"} ${fmtDate(Date.parse(day), lang)}`].filter(Boolean).join(" · ");
  const everything = radarPath({ wallet: selected }, lang);
  const closeHref = radarPath({ filter, day }, lang);

  const tile = (id: RadarFilter) => ({ selected: filter === id, href: radarPath({ filter: filter === id ? undefined : id, day, wallet: selected }, lang) });
  const name = ({ wallet }: Row) => {
    const open = wallet.id === selected;
    return <span className="flex min-w-0 flex-col items-start">
      <Link data-wallet={wallet.id} scroll={false} aria-current={open ? "true" : undefined} href={radarPath({ filter, day, wallet: wallet.id }, lang)}
        className="-my-3 inline-flex min-h-11 min-w-0 items-center gap-2 font-bold wrap-anywhere hover:text-accent">
        {open && <span aria-hidden className="size-2 shrink-0 rounded-full bg-brand" />}
        <span translate={wallet.label ? undefined : "no"} className={wallet.label ? undefined : "font-mono"}>{walletName(wallet)}</span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-mute" />
      </Link>
      <span className="type-small font-normal text-ink-soft">{[chainLabel(wallet.chain), wallet.label && <span key="address" translate="no" className="font-mono">
        {wallet.address.slice(0, 6)}…{wallet.address.slice(-4)}</span>, !wallet.active && (ru ? "на паузе" : "paused"),
      wallet.last_error && (ru ? "проверка не завершилась" : "check incomplete")].filter(Boolean).map((part, index) => <span key={index}>{index ? " · " : ""}{part}</span>)}</span>
    </span>;
  };

  // wc-handoff-in: the loaded radar shows through where the skeleton stood (motion.css, 5).
  return <div className="wc-handoff-in space-y-6">
    <div aria-live="polite" className="empty:hidden">{said && <Notice kind={said.kind}>{said.text}</Notice>}</div>
    {wallets.length > 0 && <TileGrid label={ru ? "Фильтры радара" : "Radar filters"}>
      <Tile tone="attention" label={ru ? "Рост риска" : "Risk rose"} value={all.filter(PICK.rise).length} caption={ru ? "за 7 дней" : "in 7 days"}
        icon={<ArrowUpRight />} {...tile("rise")} />
      <Tile tone="critical" label={ru ? "Высокий риск" : "High risk"} value={all.filter(PICK.high).length} caption={ru ? "балл от 70" : "score 70 and up"}
        icon={<ShieldAlert />} {...tile("high")} />
      <Tile tone="neutral" label={ru ? "На паузе" : "Paused"} value={all.filter(PICK.paused).length} caption={ru ? "не проверяем" : "not checked"}
        icon={<Pause />} {...tile("paused")} />
      <Tile tone="attention" label={ru ? "Сигналы" : "Signals"} value={signals} caption={ru ? "во «Входящих»" : "in the inbox"}
        icon={<Inbox />} href={href("/inbox?source=radar", lang)} />
    </TileGrid>}
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:items-start">
      <div className="grid min-w-0 gap-6 max-lg:contents">
        <section aria-labelledby="radar-addresses" className={`min-w-0 space-y-4 ${LIST_CARD}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="radar-addresses" className="type-h2">{ru ? "Адреса на радаре" : "Radar addresses"}</h2>
            {checked && <p className="type-meta text-ink-soft">{ru ? "Проверено" : "Checked"} {fmtDateTime(checked, lang)}&nbsp;UTC</p>}
          </div>
          {shown && <p className="flex flex-wrap items-center gap-x-4 text-sm">
            <span>{ru ? "Показаны:" : "Showing:"} <span className="font-semibold">{shown}</span></span>
            <Link className="link inline-flex min-h-11 items-center" href={everything} scroll={false}>{ru ? "Показать все" : "Show all"}</Link></p>}
          <DataTable caption={ru ? "Адреса на радаре и рост их риска" : "Radar addresses and their risk rise"} rows={rows} rowKey={row => row.wallet.id}
            empty={wallets.length ? <EmptyState title={ru ? "Таких адресов нет" : "No such addresses"}
              text={ru ? "Снимите фильтр, чтобы увидеть все адреса радара." : "Clear the filter to see every radar address."}
              action={<Link className="link inline-flex min-h-11 items-center font-semibold" href={everything} scroll={false}>{ru ? "Показать все" : "Show all"}</Link>} />
              : <EmptyState title={ru ? "На радаре пока нет адресов" : "No addresses on the radar yet"}
                text={ru ? "Добавьте адрес TRON или Bitcoin: раз в сутки проверим его и пришлём сигнал во «Входящие», если риск вырастет."
                  : "Add a TRON or Bitcoin address: we check it once a day and send a signal to the inbox if its risk rises."} />}
            columns={[
              { key: "address", header: ru ? "Адрес" : "Address", primary: true, render: name },
              { key: "risk", header: ru ? "Риск" : "Risk", render: ({ wallet }) => wallet.level && wallet.score !== null
                ? <span className="inline-flex items-center gap-2"><RiskBadge level={wallet.level} lang={lang} size="sm" /><span className="font-bold tabular-nums">{wallet.score}</span></span> : "—" },
              ...PERIODS.map((period, index) => ({ key: `d${period.days}`, header: period[lang], align: "right" as const, hideOnPhone: period.days !== 7,
                render: (row: Row) => <Delta value={row.deltas[index]} lang={lang} /> })),
              { key: "signals", header: ru ? "Сигналы" : "Signals", align: "right", render: ({ wallet }) => wallet.task
                ? <Link className="link -my-3 inline-flex min-h-11 min-w-11 items-center justify-end" href={href(taskPath(wallet.task.id, true), lang)}>
                  {wallet.task.signal_count}<span className="sr-only"> {ru ? "во «Входящих»" : "in the inbox"}: {walletName(wallet)}</span></Link>
                : <span className="text-ink-mute">—</span> },
            ]} />
          <div className="space-y-1 border-t border-rule pt-4">
            <p className="type-small text-ink-soft">{riseRule(lang)}</p>
            <Disclosure summary={ru ? "Как считается рост" : "How a rise is counted"}><RiseRules lang={lang} /></Disclosure>
          </div>
        </section>
        {wallets.length > 0 && <div className="min-w-0 max-lg:order-last"><RiseBars bars={bars} view={view} lang={lang} /></div>}
      </div>
      <aside aria-label={ru ? "Адрес и добавление" : "Address and adding"} className={`grid min-w-0 gap-6 ${focused ? "max-lg:order-first" : ""}`}>
        {selected ? <>
          {/* Phone and tablet: a sheet from below over a dimmed page; the backdrop closes it. From 1024 px: a card right of the list. */}
          <Link href={closeHref} scroll={false} aria-hidden tabIndex={-1} className="fixed inset-0 z-40 bg-ink/40 lg:hidden" />
          <div className="fixed inset-x-0 bottom-0 z-40 max-h-[88dvh] overflow-y-auto overscroll-contain rounded-t-window bg-surface px-5 pt-3 pb-8 shadow-pop
            sm:px-6 lg:static lg:max-h-none lg:overflow-visible lg:rounded-card lg:border lg:border-rule lg:p-6 lg:shadow-card">
            <span aria-hidden className="mx-auto mb-3 block h-1 w-10 rounded-full bg-line-strong lg:hidden" />
            <RadarInspector key={selected} id={selected} token={token} lang={lang} closeHref={closeHref} changed={() => setRevision(value => value + 1)} />
          </div>
        </> : wallets.length > 0 && <p className="rounded-md bg-surface-2 p-4 text-sm font-semibold max-lg:hidden">
          {ru ? "Нажмите на адрес — подробности появятся здесь." : "Choose an address: its details appear here."}</p>}
        <div id="radar-add" className={`scroll-mt-24 ${selected ? "lg:hidden" : ""}`}>
          <Panel as="section" title={ru ? "Добавить адрес" : "Add an address"} titleId="radar-add-title">
            {active >= 5 ? <Notice kind="info">{ru ? "Активных адресов уже 5 — это предел радара. Поставьте один на паузу или снимите с радара, чтобы добавить новый."
              : "There are already 5 active addresses, the radar's limit. Pause or remove one to add another."}</Notice>
              : <form className="space-y-4" onSubmit={add}>
                <p className="type-small text-ink-soft">{ru ? "Сразу проверим адрес и сохраним первый отчёт, дальше — раз в сутки. Активных адресов — до 5."
                  : "We check the address now and save its first report, then once a day. Up to 5 active addresses."}</p>
                <Field label={ru ? "Адрес TRON или Bitcoin" : "TRON or Bitcoin address"} error={refused || undefined}>
                  <Input ref={field} mono required name="address" maxLength={100} autoComplete="off" spellCheck={false} value={address}
                    onChange={event => { setAddress(event.target.value); setRefused(""); }} />
                </Field>
                <Field label={ru ? "Подпись" : "Label"} optionalLabel={ru ? "необязательно" : "optional"}>
                  <Input name="label" maxLength={60} autoComplete="off" value={label} onChange={event => setLabel(event.target.value)} />
                </Field>
                <Button type="submit" fullWidth loading={adding} loadingLabel={ru ? "Проверяем и добавляем…" : "Checking and adding…"}>{ru ? "Добавить в радар" : "Add to the radar"}</Button>
              </form>}
          </Panel>
        </div>
      </aside>
    </div>
  </div>;
}

/** A change of the score: a rise yellow with ↗ (attention, docs/UI-RULES.ru.md), a fall quiet with ↘, «—» without a comparable report. */
function Delta({ value, lang }: { value: number | undefined; lang: Lang }) {
  const ru = lang === "ru";
  if (value === undefined) return <span className="font-normal text-ink-mute">—<span className="sr-only">{ru ? " нет сравнимого отчёта" : " no comparable report"}</span></span>;
  if (value > 0) return <span className="whitespace-nowrap text-warn-text"><span aria-hidden>↗ </span>+{value}</span>;
  if (value < 0) return <span className="whitespace-nowrap font-normal text-ink-soft"><span aria-hidden>↘ </span>−{-value}</span>;
  return <span className="font-normal text-ink-soft">0</span>;
}

/** The last 30 days, oldest first: a bar counts the addresses whose score rose that day; a bar with rises filters the list. */
function RiseBars({ bars, view, lang }: { bars: { day: string; wallets: string[] }[]; view: View; lang: Lang }) {
  const ru = lang === "ru";
  const top = Math.max(...bars.map(bar => bar.wallets.length));
  const date = (value: string) => fmtDate(Date.parse(value), lang);
  return <Panel as="section" title={ru ? "Рост по дням" : "Rises by day"} titleId="radar-days">
    {top ? <div className="space-y-3">
      <p className="type-small text-ink-soft">{ru ? "Сколько адресов получили балл выше прежнего, за 30 дней. Столбец оставляет в списке эти адреса."
        : "How many addresses got a higher score, over 30 days. A bar keeps those addresses in the list."}</p>
      {/* The newest days stand on the right; on a phone the strip and its dates scroll and open at the right end. */}
      <div dir="rtl" className="overflow-x-auto">
        <div dir="ltr" className="min-w-max space-y-2 sm:min-w-0">
          <ol className="flex h-28 items-end gap-1 border-b border-rule">
            {bars.map(bar => {
              const count = bar.wallets.length;
              const picked = bar.day === view.day;
              const column = <span aria-hidden className={`block w-full rounded-t-sm ${picked ? "bg-ink" : "bg-brand"}`} style={{ height: `${count / top * 100}%` }} />;
              return count ? <li key={bar.day} className="flex h-full w-11 shrink-0 sm:w-auto sm:flex-1">
                <Link className="flex h-full w-full items-end rounded-t-sm hover:bg-surface-2" href={radarPath({ ...view, day: picked ? undefined : bar.day }, lang)} scroll={false}
                  aria-current={picked ? "true" : undefined} aria-label={`${date(bar.day)}: ${ru ? "адресов с ростом" : "addresses with a rise"} ${count}`}>{column}</Link>
              </li> : <li key={bar.day} aria-hidden className="h-full w-11 shrink-0 sm:w-auto sm:flex-1" />;
            })}
          </ol>
          <p className="type-meta flex justify-between text-ink-soft"><span>{date(bars[0].day)}</span><span>{date(bars[bars.length - 1].day)}</span></p>
        </div>
      </div>
    </div> : <p className="type-small text-ink-soft">{ru ? "За 30 дней ни один адрес не получил балл выше прежнего." : "No address got a higher score in 30 days."}</p>}
  </Panel>;
}
