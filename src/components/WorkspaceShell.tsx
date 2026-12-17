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

/** Значки нижней панели, 20 px. */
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

/** Цели верхней полосы и нижней панели: «Сегодня», три программы (открываются первым пунктом), на телефоне ещё «Поиск». */
type Target = { id: "home" | WorkspaceProgram["id"] | "search"; label: string; href: string };
function targets(lang: Lang): Target[] {
  return [
    { id: "home", label: WORKSPACE_HOME.label[lang], href: href(WORKSPACE_HOME.href, lang) },
    ...WORKSPACE_NAV.map(program => ({ id: program.id, label: program.label[lang], href: href(program.items[0].href, lang) })),
    { id: "search", label: lang === "ru" ? "Поиск" : "Search", href: href("/search", lang) },
  ];
}
const currentTarget = (location: NavLocation, page: Page) => page ?? location.program?.id;

/** Счётчик у «Relay»: ждёт вас, поэтому жёлтый; цифра видна глазу, а читалке — словами. */
function RelayCount({ count, lang, dock }: { count: number | null | undefined; lang: Lang; dock?: boolean }) {
  if (!count) return null;
  return <>
    <span aria-hidden className={`inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-sm bg-warn px-1 text-xs font-semibold text-on-signal tabular-nums ${dock
      ? "absolute top-1 left-[calc(50%+0.375rem)]" : ""}`}>{count > 99 ? "99+" : count}</span>
    <span className="sr-only">{lang === "ru" ? `, ждут вас: ${count}` : `, waiting for you: ${count}`}</span>
  </>;
}

/**
 * Цели верхней полосы (ряд) или нижней панели (пять равных колонок). Текущую цель отмечает плашка (в панели — черта сверху),
 * которая переезжает на новую цель сразу по нажатию (GlidePlate, usePicked); aria-current остаётся у настоящей страницы, пока адрес не сменился.
 */
function Programs({ location, page, lang, count, dock }: { location: NavLocation; page: Page; lang: Lang; count: number | null | undefined; dock?: boolean }) {
  const current = currentTarget(location, page);
  const [shown, pick] = usePicked(current);
  const plate = dock ? "shadow-[inset_0_2px_0_var(--ink)]" : "rounded-field bg-surface-2";
  return <ul className={dock ? "relative isolate grid grid-cols-5" : "relative isolate flex min-w-0 items-center gap-0.5"}>
    <GlidePlate as="li" watch={shown} className={plate} />
    {targets(lang).filter(target => dock || target.id !== "search").map(target => {
      const chip = shown === target.id ? `text-ink ${plate}` : `${dock ? "text-ink-mute" : "text-ink-soft"} hover:text-ink`;
      return <li key={target.id} className={dock ? "flex min-w-0" : "flex"}>
        <Link href={target.href} aria-current={current === target.id ? "page" : undefined} data-current={shown === target.id ? "" : undefined}
          onClick={event => pick(target.id, event)}
          className={dock ? `relative flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium transition-colors duration-150 ${chip}`
            : `flex tap items-center gap-2 whitespace-nowrap px-3 text-sm font-medium transition-colors duration-150 ${chip}`}>
          {dock ? <><Glyph name={target.id} /><span className="max-w-full truncate px-1">{target.label}</span></> : target.label}
          {target.id === "relay" && <RelayCount count={count} lang={lang} dock={dock} />}
        </Link>
      </li>;
    })}
  </ul>;
}

/** Меню учётной записи: почта · Учётная запись · Состояние · Язык · Публичный сайт · Выйти. */
function AccountMenu({ email, lang, onSignOut }: { email: string; lang: Lang; onSignOut: () => void }) {
  const ru = lang === "ru";
  const account = href("/account", lang);
  return <MoreMenu label={ru ? "Учётная запись" : "Account"} summary={<span aria-hidden>{(email.trim()[0] ?? "?").toUpperCase()}</span>}
    summaryClassName="grid size-9 shrink-0 place-items-center rounded-full border border-rule bg-surface-2 text-sm font-semibold text-ink transition-colors duration-150 hover:bg-plate pointer-coarse:size-11">
    <p className="truncate px-3 py-2 text-sm text-ink-soft" title={email}>{email}</p>
    <ButtonLink variant="quiet" size="sm" href={`${account}#second-factor`} icon={<KeyRound aria-hidden className="size-4" />}>{ru ? "Учётная запись" : "Account"}</ButtonLink>
    <ButtonLink variant="quiet" size="sm" href={`${account}#status`} icon={<Activity aria-hidden className="size-4" />}>{ru ? "Состояние" : "Status"}</ButtonLink>
    <div className="flex items-center gap-2 pl-3 text-sm font-medium">{ru ? "Язык" : "Language"}<span className="ml-auto"><LangSwitch lang={lang} /></span></div>
    <ButtonLink variant="quiet" size="sm" href={href("/", lang)} icon={<ArrowUpRight aria-hidden className="size-4" />}>{ru ? "Публичный сайт" : "Public site"}</ButtonLink>
    <Button variant="quiet" size="sm" icon={<LogOut aria-hidden className="size-4" />} onClick={onSignOut}>{ru ? "Выйти" : "Sign out"}</Button>
  </MoreMenu>;
}

/** Строка пунктов программы под верхней полосой: вкладки с чертой; у «Сегодня» и «Рынка» (один пункт) её нет. */
function ProgramRow({ location, lang }: { location: NavLocation; lang: Lang }) {
  const program = location.program;
  if (!program || program.items.length < 2) return null;
  const items: readonly WorkspaceItem[] = program.items;
  return <div className="border-b border-rule group-has-[[data-fullscreen]]/shell:hidden">
    <div className="mx-auto w-full max-w-shell px-1"><Tabs track={false} label={(lang === "ru" ? "Пункты: " : "Items: ") + program.label[lang]} current={location.item?.id ?? ""}
      items={items.map(item => ({ id: item.id, label: item.label[lang], href: href(item.href, lang) }))} /></div>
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
 * Рамка рабочего места. Компьютер (от 768 px): полоса 56 px во всю ширину, прилипает к верху, снизу линия — NEXUS · Сегодня · Граф ·
 * Relay (счётчик) · Рынок, справа «Поиск ⌘K» и кружок учётной записи; под ней вкладки текущей программы. Телефон: знак и
 * программа сверху, вкладки с прокруткой вбок, панель с пятью целями внизу. Поле страницы — 1240 px (max-w-shell с px-4).
 * Страница с `data-fullscreen` на любом своём элементе прячет вкладки, верх телефона и нижнюю панель и берёт всю ширину.
 * С 768 px над ней остаётся полоса: высота страницы calc(100dvh - 3.5rem). На телефоне полосы нет (у стола своя шапка 48 px
 * со «←»): высота 100dvh.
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
  const account = session
    ? <AccountMenu email={email} lang={lang} onSignOut={signOut.start} />
    : owner && <span aria-hidden className="size-9 shrink-0 rounded-full bg-surface-2 pointer-coarse:size-11" />;
  const frame = "mx-auto w-full max-w-shell px-4 group-has-[[data-fullscreen]]/shell:max-w-none";

  return <div className="group/shell flex flex-1 flex-col">
    <a href="#workspace-content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-field focus:bg-brand focus:px-4 focus:py-3 focus:font-medium focus:text-brand-ink">
      {ru ? "К содержимому" : "Skip to content"}
    </a>
    <header className="sticky top-0 z-30 border-b border-rule bg-paper max-md:hidden">
      <nav aria-label={ru ? "Программы" : "Programs"} className={`@container flex h-[calc(3.5rem-1px)] items-center justify-between gap-3 ${frame}`}>
        <div className="flex min-w-0 items-center gap-3">
          <Location render={(_, page) => <Link href={home} aria-current={page === "home" ? "page" : undefined} translate="no"
            className="flex tap shrink-0 items-center gap-2.5 text-lg text-ink">
            <BrandMark /><BrandName lang={lang} /><span className="sr-only"> — {WORKSPACE_HOME.label[lang]}</span>
          </Link>} />
          {owner && <>
            <span aria-hidden className="h-5 w-px shrink-0 bg-line-strong" />
            <Location render={(location, page) => <Programs location={location} page={page} lang={lang} count={count} />} />
          </>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {owner ? <WorkspaceSearchLink lang={lang} /> : <LangSwitch lang={lang} />}
          {account}
        </div>
      </nav>
    </header>
    <header className="flex items-center justify-between gap-3 px-4 pt-2 pb-1 md:hidden group-has-[[data-fullscreen]]/shell:hidden">
      <Location render={location => <Link href={home} translate="no" className="flex tap min-w-0 items-center gap-2 text-lg text-ink">
        <BrandMark /><BrandName lang={lang} /><span className="sr-only"> — {WORKSPACE_HOME.label[lang]}</span>
        {location.program && <span className="truncate text-sm font-medium text-ink-mute">{location.program.label[lang]}</span>}
      </Link>} />
      {owner ? account : <LangSwitch lang={lang} />}
    </header>
    {owner && <Location render={location => <ProgramRow location={location} lang={lang} />} />}
    <main id="workspace-content" tabIndex={-1} className={`min-w-0 flex-1 scroll-mt-20 pt-5 md:pt-7 md:pb-12 group-has-[[data-fullscreen]]/shell:p-0! ${frame} ${owner ? "pb-24" : "pb-10"}`}>
      {children}
    </main>
    {owner && <Location render={(location, page) => <nav aria-label={ru ? "Программы" : "Programs"}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-surface pb-[env(safe-area-inset-bottom)] md:hidden group-has-[[data-fullscreen]]/shell:hidden">
      <Programs location={location} page={page} lang={lang} count={count} dock />
    </nav>} />}
    <ConfirmDialog lang={lang} open={!!signOut.pending} busy={signOut.busy} title={ru ? "Выйти и удалить черновики?" : "Sign out and delete drafts?"}
      confirmLabel={ru ? "Выйти и удалить" : "Sign out and delete"} cancelLabel={ru ? "Остаться" : "Stay signed in"}
      onConfirm={signOut.confirm} onCancel={signOut.cancel}>
      {ru ? `Несохранённые черновики кейсов на этом устройстве (${signOut.pending?.length ?? 0}) будут удалены.` : `Unsaved case drafts on this device (${signOut.pending?.length ?? 0}) will be deleted.`}
    </ConfirmDialog>
  </div>;
}
