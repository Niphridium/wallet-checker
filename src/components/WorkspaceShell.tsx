"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  ArrowUpRight, FileText, FolderOpen, GitBranch, Inbox, ListChecks, LogOut, Menu, MessagesSquare, Network, Radar, ScanSearch, ScrollText, Upload, X, type LucideIcon,
} from "lucide-react";
import { BrandMark, BrandName } from "@/components/ui/Brand";
import { Button } from "@/components/ui/Button";
import { LangSwitch } from "@/components/ui/LangSwitch";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { MoreMenu } from "@/components/ui/MoreMenu";
import { WorkspaceSearchLink } from "@/components/WorkspaceSearch";
import { WORKSPACE_HOME, WORKSPACE_NAV, currentNav, type NavLocation, type WorkspaceItem, type WorkspaceProgram } from "@/app/[lang]/(workspace)/nav";
import { InboxBadge } from "@/programs/relay/inbox/InboxBadge";
import { ownerCaseDraftKeys } from "@/lib/cases/browser-draft";
import { href, type Lang } from "@/lib/i18n";
import { browserStorage } from "@/lib/storage/browser";
import { useBrowserSession } from "@/lib/storage/use-session";

const ICONS: Record<WorkspaceItem["icon"], LucideIcon> = {
  check: ScanSearch, investigations: Network, radar: Radar, reports: FileText, lists: ListChecks, cases: FolderOpen, assistant: MessagesSquare,
  audit: ScrollText, inbox: Inbox, flows: GitBranch, uploads: Upload,
};

type Located = (location: NavLocation, home: boolean) => ReactNode;

const noSubscription = () => () => {};
/** До гидрации вход считается «проверяется»: разметка сервера не зависит от того, были ли ключи Supabase при сборке. */
function useHydrated() {
  return useSyncExternalStore(noSubscription, () => true, () => false);
}

/** Программа и пункт по адресу. Адрес страницы с неизвестным при сборке параметром читается после загрузки, поэтому Suspense. */
function Location({ render }: { render: Located }) {
  return <Suspense fallback={render({}, false)}><PathLocation render={render} /></Suspense>;
}

function PathLocation({ render }: { render: Located }) {
  const pathname = usePathname();
  const location = currentNav(pathname);
  if (location.item?.id === "cases" && !/\/cases\/?$/.test(pathname)) return <GraphCaseLocation pathname={pathname} render={render} />;
  return render(location, /^\/(?:ru|en)\/account\/?$/.test(pathname));
}

/** Кейс, открытый из «Расследований» (`from=graphs`), остаётся в программе «Граф». */
function GraphCaseLocation({ pathname, render }: { pathname: string; render: Located }) {
  return render(currentNav(pathname, useSearchParams()), false);
}

const sideItem = "flex min-h-11 items-center gap-3 rounded px-3 text-sm font-medium transition-colors duration-150";
const sideState = (current: boolean) => current ? "bg-brand-tint text-ink shadow-[inset_2px_0_0_var(--accent)]" : "text-ink-soft hover:bg-surface-2 hover:text-ink";

function ProgramItems({ program, location, lang, onNavigate, heading }: {
  program: WorkspaceProgram; location: NavLocation; lang: Lang; onNavigate?: () => void; heading: boolean;
}) {
  const items: readonly WorkspaceItem[] = program.items;
  return <div>
    {heading && <p className="type-kicker px-3 pb-2">{program.label[lang]}</p>}
    <ul className="space-y-1">
      {items.map(item => {
        const Icon = ICONS[item.icon];
        const current = location.item?.id === item.id;
        return <li key={item.id}>
          <Link href={href(item.href, lang)} aria-current={current ? "page" : undefined} onClick={onNavigate} className={`${sideItem} ${sideState(current)}`}>
            <Icon aria-hidden className="size-5 shrink-0" />{item.label[lang]}
          </Link>
        </li>;
      })}
    </ul>
  </div>;
}

/** Пункты текущей программы; на «Сегодня» и в поиске программы нет — тогда все программы с заголовками. */
function SectionNav({ location, lang, onNavigate }: { location: NavLocation; lang: Lang; onNavigate?: () => void }) {
  const programs = location.program ? [location.program] : WORKSPACE_NAV;
  return <nav aria-label={lang === "ru" ? "Разделы" : "Sections"} className="space-y-6">
    {programs.map(program => <ProgramItems key={program.id} program={program} location={location} lang={lang} onNavigate={onNavigate} heading />)}
  </nav>;
}

function ProgramSwitcher({ location, lang, onNavigate, phone }: { location: NavLocation; lang: Lang; onNavigate?: () => void; phone?: boolean }) {
  return <nav aria-label={lang === "ru" ? "Программы" : "Programs"}>
    <ul className={phone ? "grid grid-cols-3 gap-2" : "flex h-16 items-stretch"}>
      {WORKSPACE_NAV.map(program => {
        const current = location.program?.id === program.id;
        return <li key={program.id} className="flex">
          <Link href={href(program.items[0].href, lang)} aria-current={current ? "page" : undefined} onClick={onNavigate}
            className={phone
              ? `flex min-h-11 flex-1 items-center justify-center rounded border text-sm font-semibold transition-colors duration-150 ${current ? "border-accent bg-brand-tint text-ink" : "border-control text-ink-soft hover:bg-surface-2 hover:text-ink"}`
              : `inline-flex items-center border-b-2 px-3 font-medium transition-colors duration-150 ${current ? "border-accent text-ink" : "border-transparent text-ink-soft hover:text-ink"}`}>
            {program.label[lang]}
          </Link>
        </li>;
      })}
    </ul>
  </nav>;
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

export function WorkspaceShell({ children, lang, url, publicKey }: { children: ReactNode; lang: Lang; url?: string; publicKey?: string }) {
  const hydrated = useHydrated();
  const session = useBrowserSession(url, publicKey);
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const signOut = useSignOut(url, publicKey, session?.user.id);
  const ru = lang === "ru";
  const owner = !hydrated || session !== null;
  const home = href(WORKSPACE_HOME.href, lang);
  const close = () => dialog?.close();

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 64rem)");
    const closeOnDesktop = () => { if (desktop.matches && dialog?.open) dialog.close(); };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, [dialog]);

  const brand = (current: boolean) => <Link href={home} aria-current={current ? "page" : undefined} title={WORKSPACE_HOME.label[lang]}
    className="flex min-h-11 min-w-0 items-center gap-2 font-semibold text-ink" translate="no">
    <BrandMark /><BrandName lang={lang} /><span className="sr-only"> — {WORKSPACE_HOME.label[lang]}</span>
  </Link>;
  const signOutButton = <Button variant="quiet" size="sm" icon={<LogOut aria-hidden className="size-4" />} onClick={() => { close(); signOut.start(); }}>
    {ru ? "Выйти" : "Sign out"}
  </Button>;
  const publicSite = <Link href={href("/", lang)} className="link inline-flex min-h-11 items-center gap-2 px-3 text-sm" onClick={close}>
    <ArrowUpRight aria-hidden className="size-4" />{ru ? "Публичный сайт" : "Public site"}
  </Link>;

  return <div className="flex flex-1 flex-col">
    <a href="#workspace-content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded focus:bg-brand focus:p-3 focus:text-brand-ink">
      {ru ? "К содержимому" : "Skip to content"}
    </a>
    <header className="sticky top-0 z-30 border-b border-rule bg-surface">
      <div className="flex h-16 items-center gap-3 px-4 sm:px-6">
        {owner && <Button size="sm" className="lg:hidden" icon={<Menu aria-hidden className="size-5" />} aria-controls="workspace-menu" aria-expanded={menuOpen}
          disabled={!dialog} onClick={() => { if (dialog && !dialog.open) { dialog.showModal(); setMenuOpen(true); } }}>{ru ? "Меню" : "Menu"}</Button>}
        <Location render={(_, current) => brand(current)} />
        {owner && <div className="ml-4 hidden lg:block"><Location render={location => <ProgramSwitcher location={location} lang={lang} />} /></div>}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {owner && <div className="hidden sm:block"><WorkspaceSearchLink lang={lang} /></div>}
          {session && url && publicKey ? <InboxBadge url={url} publicKey={publicKey} lang={lang} /> : owner && <span aria-hidden className="size-11" />}
          <div className={owner ? "hidden sm:block" : undefined}><LangSwitch lang={lang} /></div>
          {session && <div className="hidden lg:block">
            <MoreMenu label={ru ? "Аккаунт" : "Account"}>
              <p className="truncate px-3 py-2 text-sm text-ink-soft" title={session.user.email}>{session.user.email}</p>
              {publicSite}
              {signOutButton}
            </MoreMenu>
          </div>}
        </div>
      </div>
    </header>
    <div className="flex flex-1">
      {owner && <aside className="sticky top-16 hidden h-[calc(100dvh-4rem)] w-60 shrink-0 overflow-y-auto border-r border-rule bg-surface px-3 py-6 lg:block">
        <Location render={location => <SectionNav location={location} lang={lang} />} />
      </aside>}
      <main id="workspace-content" tabIndex={-1}
        className={`mx-auto w-full min-w-0 max-w-6xl flex-1 scroll-mt-16 px-4 py-8 sm:px-8 has-[[data-wide]]:max-w-wide${owner ? " lg:mx-0" : ""}`}>
        {children}
      </main>
    </div>
    {owner && <dialog ref={setDialog} id="workspace-menu" aria-labelledby="workspace-menu-title" onClose={() => setMenuOpen(false)}
      className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-[min(20rem,calc(100%-2rem))] max-w-none overflow-y-auto overscroll-contain border-r border-rule bg-surface p-4 text-ink backdrop:bg-ink/40">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 id="workspace-menu-title" className="type-h3">{ru ? "Меню" : "Menu"}</h2>
        <Button size="sm" aria-label={ru ? "Закрыть меню" : "Close menu"} title={ru ? "Закрыть меню" : "Close menu"} onClick={close}><X aria-hidden className="size-5" /></Button>
      </div>
      <Location render={location => <div className="space-y-6">
        <ProgramSwitcher location={location} lang={lang} onNavigate={close} phone />
        <SectionNav location={location} lang={lang} onNavigate={close} />
      </div>} />
      <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-rule pt-4 sm:hidden">
        <WorkspaceSearchLink lang={lang} /><LangSwitch lang={lang} />
      </div>
      <div className="mt-6 space-y-1 border-t border-rule pt-4">
        <Location render={(_, current) => <Link href={home} aria-current={current ? "page" : undefined} onClick={close} className={`${sideItem} ${sideState(current)}`}>
          {WORKSPACE_HOME.label[lang]}
        </Link>} />
        {session && <p className="truncate px-3 py-2 text-sm text-ink-soft" title={session.user.email}>{session.user.email}</p>}
        {publicSite}
        {session && signOutButton}
      </div>
    </dialog>}
    <ConfirmDialog open={!!signOut.pending} busy={signOut.busy} title={ru ? "Выйти и удалить черновики?" : "Sign out and delete drafts?"}
      confirmLabel={ru ? "Выйти и удалить" : "Sign out and delete"} cancelLabel={ru ? "Остаться" : "Stay signed in"}
      onConfirm={signOut.confirm} onCancel={signOut.cancel}>
      {ru ? `Несохранённые черновики кейсов на этом устройстве (${signOut.pending?.length ?? 0}) будут удалены.` : `Unsaved case drafts on this device (${signOut.pending?.length ?? 0}) will be deleted.`}
    </ConfirmDialog>
  </div>;
}
