"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useState, useSyncExternalStore, type ReactNode } from "react";
import { Activity, ArrowUpRight, KeyRound, LogOut } from "lucide-react";
import { BrandMark, BrandName } from "@/components/ui/Brand";
import { Button, ButtonLink } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { GlidePlate, usePicked } from "@/components/ui/Glide";
import { LangSwitch } from "@/components/ui/LangSwitch";
import { MoreMenu } from "@/components/ui/MoreMenu";
import { Tabs } from "@/components/ui/Tabs";
import { WorkspaceSearchLink } from "@/components/WorkspaceSearch";
import { WORKSPACE_HOME, WORKSPACE_NAV, currentNav, type NavLocation, type WorkspaceItem, type WorkspaceProgram } from "@/app/[lang]/(workspace)/nav";
import { useInboxCount } from "@/programs/relay/inbox/inbox-count";
import { ownerCaseDraftKeys } from "@/lib/cases/browser-draft";
import { href, type Lang } from "@/lib/i18n";
import { browserStorage } from "@/lib/storage/browser";
import { useBrowserSession } from "@/lib/storage/use-session";

/** Страница вне программ: «Сегодня» или поиск; на них нет строки пунктов. */
type Page = "home" | "search" | undefined;
type Located = (location: NavLocation, page: Page) => ReactNode;

const noSubscription = () => () => {};
/** До гидрации вход считается «проверяется»: разметка сервера не зависит от того, были ли ключи Supabase при сборке. */
function useHydrated() {
  return useSyncExternalStore(noSubscription, () => true, () => false);
}

/** Программа и пункт по адресу. Адрес страницы с неизвестным при сборке параметром читается после загрузки, поэтому Suspense. */
function Location({ render }: { render: Located }) {
  return <Suspense fallback={render({}, undefined)}><PathLocation render={render} /></Suspense>;
}

function PathLocation({ render }: { render: Located }) {
  const pathname = usePathname();
  const location = currentNav(pathname);
  if (location.item?.id === "cases" && !/\/cases\/?$/.test(pathname)) return <GraphCaseLocation pathname={pathname} render={render} />;
  const page = /^\/(?:ru|en)\/account\/?$/.test(pathname) ? "home" : /^\/(?:ru|en)\/search\/?$/.test(pathname) ? "search" : undefined;
  return render(location, page);
}

/** Кейс, открытый из «Расследований» (`from=graphs`), остаётся в программе «Граф». */
function GraphCaseLocation({ pathname, render }: { pathname: string; render: Located }) {
  return render(currentNav(pathname, useSearchParams()), undefined);
}

/** Значки дока, 20 px, как в «Стеклянном пульте». */
const GLYPHS = {
  home: <><rect x="4" y="5.5" width="16" height="14.5" rx="3" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" /></>,
  graph: <><circle cx="12" cy="5.5" r="2.5" /><circle cx="5.5" cy="18" r="2.5" /><circle cx="18.5" cy="18" r="2.5" /><path d="M10.85 7.72 6.65 15.78M13.15 7.72l4.2 8.06M8 18h8" /></>,
  relay: <path d="M4.5 8.5h14M15 5l3.5 3.5L15 12M19.5 15.5h-14M9 12l-3.5 3.5L9 19" />,
  market: <path d="M4 16.5 9 11.5l3.5 3.5L20 7.5M15.5 7.5H20V12" />,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>,
} as const;

function Glyph({ name }: { name: keyof typeof GLYPHS }) {
  return <svg aria-hidden viewBox="0 0 24 24" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">{GLYPHS[name]}</svg>;
}

/** Цели капсулы и дока: «Сегодня», три программы (открываются первым пунктом), на телефоне ещё «Поиск». */
type Target = { id: "home" | WorkspaceProgram["id"] | "search"; label: string; href: string };
function targets(lang: Lang): Target[] {
  return [
    { id: "home", label: WORKSPACE_HOME.label[lang], href: href(WORKSPACE_HOME.href, lang) },
    ...WORKSPACE_NAV.map(program => ({ id: program.id, label: program.label[lang], href: href(program.items[0].href, lang) })),
    { id: "search", label: lang === "ru" ? "Поиск" : "Search", href: href("/search", lang) },
  ];
}
const currentTarget = (location: NavLocation, page: Page) => page ?? location.program?.id;

/** Счётчик у «Relay»: цифра видна глазу, а читалке — словами. */
function RelayCount({ count, lang, dock }: { count: number | null | undefined; lang: Lang; dock?: boolean }) {
  if (!count) return null;
  return <>
    <span aria-hidden className={`inline-flex items-center justify-center rounded-full bg-on-nav font-extrabold text-ink tabular-nums ${dock
      ? "absolute top-0.75 left-[calc(50%+0.375rem)] h-4.5 min-w-4.5 px-1.25 text-xs" : "h-5.5 min-w-5.5 px-1.5 text-xs"}`}>{count > 99 ? "99+" : count}</span>
    <span className="sr-only">{lang === "ru" ? `, ждут вас: ${count}` : `, waiting for you: ${count}`}</span>
  </>;
}

/**
 * Цели капсулы (ряд) или дока (пять равных колонок). Чип текущей цели — плашка, которая переезжает на новую цель сразу
 * по нажатию (GlidePlate, usePicked); aria-current остаётся у настоящей страницы, пока адрес не сменился.
 */
function Programs({ location, page, lang, count, dock }: { location: NavLocation; page: Page; lang: Lang; count: number | null | undefined; dock?: boolean }) {
  const current = currentTarget(location, page);
  const [shown, pick] = usePicked(current);
  return <ul className={dock ? "relative isolate grid grid-cols-5 gap-0.5 rounded-full bg-nav p-1.5 shadow-dock" : "relative isolate flex min-w-0 items-center gap-0.5"}>
    <GlidePlate as="li" watch={shown} className="rounded-full bg-nav-chip" />
    {targets(lang).filter(target => dock || target.id !== "search").map(target => {
      const chip = shown === target.id ? "bg-nav-chip text-on-nav" : "text-nav-muted hover:text-on-nav";
      return <li key={target.id} className={dock ? "flex min-w-0" : "flex"}>
        <Link href={target.href} aria-current={current === target.id ? "page" : undefined} data-current={shown === target.id ? "" : undefined}
          onClick={event => pick(target.id, event)}
          className={dock ? `relative flex h-13 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-full text-xs font-bold transition-colors duration-150 ${chip}`
            : `flex h-11 items-center gap-2 whitespace-nowrap rounded-full px-3.5 text-md font-semibold transition-colors duration-150 lg:px-4 ${chip}`}>
          {dock ? <><Glyph name={target.id} /><span className="max-w-full truncate px-1">{target.label}</span></> : target.label}
          {target.id === "relay" && <RelayCount count={count} lang={lang} dock={dock} />}
        </Link>
      </li>;
    })}
  </ul>;
}

/** Меню учётной записи: почта · Учётная запись · Состояние · Язык · Публичный сайт · Выйти. */
function AccountMenu({ email, lang, dark, onSignOut }: { email: string; lang: Lang; dark?: boolean; onSignOut: () => void }) {
  const ru = lang === "ru";
  const account = href("/account", lang);
  return <MoreMenu label={ru ? "Учётная запись" : "Account"} summary={<span aria-hidden>{(email.trim()[0] ?? "?").toUpperCase()}</span>}
    summaryClassName={`grid size-11 shrink-0 place-items-center rounded-full text-base font-extrabold transition-colors duration-150 ${dark ? "bg-nav text-on-nav hover:bg-nav-chip" : "bg-on-nav text-ink hover:bg-surface"}`}>
    <p className="truncate px-4 py-2 text-sm text-ink-soft" title={email}>{email}</p>
    <ButtonLink variant="quiet" size="sm" href={`${account}#second-factor`} icon={<KeyRound aria-hidden className="size-4" />}>{ru ? "Учётная запись" : "Account"}</ButtonLink>
    <ButtonLink variant="quiet" size="sm" href={`${account}#status`} icon={<Activity aria-hidden className="size-4" />}>{ru ? "Состояние" : "Status"}</ButtonLink>
    <div className="flex items-center gap-2 pl-4 text-sm font-bold">{ru ? "Язык" : "Language"}<span className="ml-auto"><LangSwitch lang={lang} /></span></div>
    <ButtonLink variant="quiet" size="sm" href={href("/", lang)} icon={<ArrowUpRight aria-hidden className="size-4" />}>{ru ? "Публичный сайт" : "Public site"}</ButtonLink>
    <Button variant="quiet" size="sm" icon={<LogOut aria-hidden className="size-4" />} onClick={onSignOut}>{ru ? "Выйти" : "Sign out"}</Button>
  </MoreMenu>;
}

/** Строка пунктов программы под капсулой: сегменты на фоне страницы; у «Сегодня» и «Рынка» (один пункт) её нет. */
function ProgramRow({ location, lang }: { location: NavLocation; lang: Lang }) {
  const program = location.program;
  if (!program || program.items.length < 2) return null;
  const items: readonly WorkspaceItem[] = program.items;
  return <div className="-mx-1 mt-2 md:mt-1.5 group-has-[[data-fullscreen]]/shell:hidden">
    <Tabs track={false} label={(lang === "ru" ? "Пункты: " : "Items: ") + program.label[lang]} current={location.item?.id ?? ""}
      items={items.map(item => ({ id: item.id, label: item.label[lang], href: href(item.href, lang) }))} />
  </div>;
}

/** Несохранённые черновики кейсов хранят заметки и адреса: после выхода они не остаются на общем компьютере. */
function useSignOut(url: string | undefined, publicKey: string | undefined, owner: string | undefined) {
  const [drafts, setDrafts] = useState<Array<readonly [Storage, string]>>();
  const [busy, setBusy] = useState(false);
  async function finish(keys: Array<readonly [Storage, string]>) {
    if (!url || !publicKey) return;
    setBusy(true);
    for (const [storage, key] of keys) storage.removeItem(key);
    await browserStorage(url, publicKey).auth.signOut();
    setBusy(false);
    setDrafts(undefined);
  }
  function start() {
    if (!owner) return;
    const keys = [localStorage, sessionStorage].flatMap(storage => ownerCaseDraftKeys(owner, storage).map(key => [storage, key] as const));
    if (keys.length) setDrafts(keys);
    else void finish(keys);
  }
  return { start, busy, pending: drafts, confirm: () => drafts && void finish(drafts), cancel: () => setDrafts(undefined) };
}

/**
 * Рамка рабочего места «Стеклянного пульта». Компьютер (от 768 px): тёмная капсула 56 px в 20 px от верха — «Nexus» · Сегодня · Граф ·
 * Relay (счётчик) · Рынок, справа «Поиск ⌘K» и кружок учётной записи; под ней пункты текущей программы сегментами. Телефон: знак и
 * программа сверху, пункты сегментами с прокруткой вбок, док внизу. Поле страницы — 1240 px (max-w-shell с px-4).
 * Страница с `data-fullscreen` на любом своём элементе прячет строку пунктов, верх телефона и док и берёт всю ширину без 24 px.
 * С 768 px над ней остаётся капсула, её полоса — 4 rem (4 + 56 + 4 px): высота страницы calc(100dvh - 4rem). На телефоне капсулы
 * нет (у стола своя шапка 48 px со «←»), остаётся отступ 4 px: высота calc(100dvh - 0.25rem). `data-wide` расширяет поле до 1600 px (кейс).
 */
export function WorkspaceShell({ children, lang, url, publicKey }: { children: ReactNode; lang: Lang; url?: string; publicKey?: string }) {
  const hydrated = useHydrated();
  const session = useBrowserSession(url, publicKey);
  const signOut = useSignOut(url, publicKey, session?.user.id);
  const count = useInboxCount(session ? url : undefined, session ? publicKey : undefined);
  const ru = lang === "ru";
  const owner = !hydrated || session !== null;
  const email = session?.user.email ?? "";
  const home = href(WORKSPACE_HOME.href, lang);
  const account = (dark?: boolean) => session
    ? <AccountMenu email={email} lang={lang} dark={dark} onSignOut={signOut.start} />
    : owner && <span aria-hidden className={`size-11 shrink-0 rounded-full ${dark ? "bg-nav" : "bg-nav-chip"}`} />;

  return <div className="group/shell flex flex-1 flex-col">
    <a href="#workspace-content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-brand focus:px-4 focus:py-3 focus:font-bold focus:text-brand-ink">
      {ru ? "К содержимому" : "Skip to content"}
    </a>
    <div className="mx-auto flex w-full max-w-shell flex-1 flex-col px-4 has-[[data-wide]]:max-w-wide has-[[data-fullscreen]]:max-w-none has-[[data-fullscreen]]:px-3">
      <header className="sticky top-5 z-30 mt-5 hidden md:block group-has-[[data-fullscreen]]/shell:top-1 group-has-[[data-fullscreen]]/shell:mt-1">
        <nav aria-label={ru ? "Программы" : "Programs"} className="@container flex h-14 items-center justify-between gap-2 rounded-full bg-nav p-1.5 text-on-nav md:gap-3">
          <div className="flex min-w-0 items-center gap-1 rounded-full max-md:-m-1 max-md:overflow-x-auto max-md:p-1 max-md:[scrollbar-width:none]">
            <Location render={(_, page) => <Link href={home} aria-current={page === "home" ? "page" : undefined} translate="no"
              className="flex h-11 shrink-0 items-center gap-2 rounded-full pr-3 pl-2.5 text-lg font-extrabold tracking-tight text-on-nav">
              <BrandMark /><BrandName lang={lang} /><span className="sr-only"> — {WORKSPACE_HOME.label[lang]}</span>
            </Link>} />
            {owner && <>
              <span aria-hidden className="h-5 w-px shrink-0 bg-on-nav/15" />
              <Location render={(location, page) => <Programs location={location} page={page} lang={lang} count={count} />} />
            </>}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {owner ? <WorkspaceSearchLink lang={lang} /> : <LangSwitch lang={lang} tone="nav" />}
            {account()}
          </div>
        </nav>
      </header>
      <header className="flex items-center justify-between gap-3 pt-3 md:hidden group-has-[[data-fullscreen]]/shell:hidden">
        <Location render={location => <Link href={home} translate="no" className="flex min-h-11 min-w-0 items-center gap-2 text-lg font-extrabold tracking-tight text-ink">
          <BrandMark /><BrandName lang={lang} /><span className="sr-only"> — {WORKSPACE_HOME.label[lang]}</span>
          {location.program && <span className="truncate font-semibold text-ink-soft">· {location.program.label[lang]}</span>}
        </Link>} />
        {owner ? account(true) : <LangSwitch lang={lang} />}
      </header>
      {owner && <Location render={location => <ProgramRow location={location} lang={lang} />} />}
      <main id="workspace-content" tabIndex={-1}
        className={`w-full min-w-0 flex-1 scroll-mt-24 pt-6 md:pt-7 md:pb-10 group-has-[[data-fullscreen]]/shell:pt-1! group-has-[[data-fullscreen]]/shell:pb-0! ${owner ? "pb-28" : "pb-10"}`}>
        {children}
      </main>
    </div>
    {owner && <Location render={(location, page) => <nav aria-label={ru ? "Программы" : "Programs"}
      className="fixed inset-x-0 bottom-0 z-30 px-3 pt-2 pb-[max(0.875rem,env(safe-area-inset-bottom))] md:hidden group-has-[[data-fullscreen]]/shell:hidden">
      <Programs location={location} page={page} lang={lang} count={count} dock />
    </nav>} />}
    <ConfirmDialog lang={lang} open={!!signOut.pending} busy={signOut.busy} title={ru ? "Выйти и удалить черновики?" : "Sign out and delete drafts?"}
      confirmLabel={ru ? "Выйти и удалить" : "Sign out and delete"} cancelLabel={ru ? "Остаться" : "Stay signed in"}
      onConfirm={signOut.confirm} onCancel={signOut.cancel}>
      {ru ? `Несохранённые черновики кейсов на этом устройстве (${signOut.pending?.length ?? 0}) будут удалены.` : `Unsaved case drafts on this device (${signOut.pending?.length ?? 0}) will be deleted.`}
    </ConfirmDialog>
  </div>;
}
