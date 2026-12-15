"use client";

import Link from "next/link";
import { useSelectedLayoutSegments } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import {
  ArrowUpRight, Bell, BookOpen, Building2, ClipboardCheck, ClipboardList, FileSearch, FolderOpen, History, LayoutDashboard,
  ArrowLeftRight, Radar, KeyRound, MessagesSquare, Layers, List, Menu, Network, Plus, ScanSearch, ShieldCheck, UserRound, X,
} from "lucide-react";
import { LangSwitch, Mark } from "@/components/SiteHeader";
import { WorkspaceSearchLink } from "@/components/WorkspaceSearch";
import { href, type Lang } from "@/lib/i18n";

const sections = [
  { title: { ru: "Анализ", en: "Analysis" }, items: [
    { path: "/assistant", key: "assistant", title: { ru: "Помощник", en: "Assistant" }, icon: MessagesSquare },
    { path: "/analysis/wallet", key: "analysis", title: { ru: "Проверка кошелька", en: "Wallet check" }, icon: ScanSearch },
    { path: "/analysis/transaction", key: "analysis/transaction", title: { ru: "Анализ транзакции", en: "Transaction analysis" }, icon: ArrowLeftRight },
    { path: "/analysis/batch", key: "analysis/batch", title: { ru: "Пакетная проверка", en: "Batch checks" }, icon: Layers },
    { path: "/analysis/history", key: "analysis/history", title: { ru: "История анализов", en: "Analysis history" }, icon: History },
    { path: "/risk-reports", key: "risk-reports", title: { ru: "Отчёты о риске", en: "Risk reports" }, icon: FileSearch },
    { path: "/address-history", key: "address-history", title: { ru: "Поиск упоминаний", en: "Address mentions" }, icon: ClipboardList },
  ] },
  { title: { ru: "Расследования", en: "Investigations" }, items: [
    { path: "/graphs/new", key: "graphs/new", title: { ru: "Графы", en: "Graphs" }, icon: Network },
    { path: "/graphs", key: "graphs", title: { ru: "Сохранённые графы", en: "Saved graphs" }, icon: FolderOpen },
    { path: "/cases", key: "cases", title: { ru: "Кейсы", en: "Cases" }, icon: FolderOpen },
    { path: "/review/case/inbox", key: "review/case", title: { ru: "Входящие рецензии", en: "Review inbox" }, icon: ClipboardCheck },
  ] },
  { title: { ru: "Контроль", en: "Compliance" }, items: [
    { path: "/radar", key: "radar", title: { ru: "Радар кошельков", en: "Wallet radar" }, icon: Radar },
    { path: "/monitoring/alerts", key: "monitoring/alerts", title: { ru: "Алерты", en: "Alerts" }, icon: Bell },
    { path: "/entities", key: "entities", title: { ru: "Метки адресов", en: "Address labels" }, icon: ShieldCheck },
    { path: "/lists", key: "lists", title: { ru: "Личные списки", en: "Personal lists" }, icon: List },
    { path: "/travel-rule", key: "travel-rule", title: { ru: "Демо Travel Rule", en: "Travel Rule demo" }, icon: BookOpen },
    { path: "/review/kyc", key: "review/kyc", title: { ru: "Демо KYC", en: "KYC demo" }, icon: UserRound },
    { path: "/review/kyb", key: "review/kyb", title: { ru: "Демо KYB", en: "KYB demo" }, icon: Building2 },
    { path: "/settings/risk", key: "settings/risk", title: { ru: "Профиль риска", en: "Risk profile" }, icon: ShieldCheck },
    { path: "/integrations", key: "integrations", title: { ru: "Интеграции", en: "Integrations" }, icon: KeyRound },
  ] },
];

const itemClass = "flex min-h-10 min-w-0 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium outline-offset-2 focus-visible:outline-2 focus-visible:outline-brand";

function WorkspaceMenu({ lang, active, close }: { lang: Lang; active?: string; close?: () => void }) {
  const ru = lang === "ru";
  function classes(key: string) {
    return `${itemClass} ${key === active ? "bg-brand-tint text-brand" : "text-ink-soft hover:bg-surface-2 hover:text-ink"}`;
  }
  return <nav aria-label={ru ? "Разделы кабинета" : "Workspace navigation"} className="space-y-5">
    <Link href={href("/account", lang)} className={classes("account")} aria-current={active === "account" ? "page" : undefined} onClick={close}>
      <LayoutDashboard size={17} aria-hidden />{ru ? "Обзор" : "Overview"}
    </Link>
    {sections.map(section => {
      const primary = ["analysis", "risk-reports", "graphs/new", "cases", "radar", "monitoring/alerts"];
      const main = section.items.filter(item => primary.includes(item.key));
      const more = section.items.filter(item => !primary.includes(item.key));
      const itemLink = ({ path, key, title, icon: Icon }: typeof main[number]) => <li key={path}>
        <Link href={href(path, lang)} className={classes(key)} aria-current={active === key ? "page" : undefined} onClick={close}>
          <Icon className="shrink-0" size={17} aria-hidden />{title[lang]}
        </Link>
      </li>;
      return <div key={section.title.en}>
        <p className="px-3 pb-1 text-xs font-semibold text-ink-soft">{section.title[lang]}</p>
        <ul>{main.map(itemLink)}</ul>
        <details key={active} open={more.some(item => item.key === active)}>
          <summary className="cursor-pointer rounded-lg py-2 pl-3 text-xs text-ink-soft hover:text-ink"
            aria-label={(ru ? "Ещё в разделе " : "More in ") + section.title[lang]}>{ru ? "Ещё" : "More"}</summary>
          <ul>{more.map(itemLink)}</ul>
        </details>
      </div>;
    })}
    <Link href={href("/", lang)} className={`${itemClass} border-t border-rule text-ink-soft hover:text-ink`} onClick={close}>
      <ArrowUpRight size={17} aria-hidden />{ru ? "Публичный сайт" : "Public site"}
    </Link>
  </nav>;
}

function ActiveWorkspaceMenu({ lang, close }: { lang: Lang; close?: () => void }) {
  const [section, subsection] = useSelectedLayoutSegments();
  const active = section === "report" ? "risk-reports"
    : (section === "graphs" && subsection === "new") || section === "review" || (section === "settings" && subsection === "risk") || (section === "monitoring" && subsection === "alerts")
      || (section === "analysis" && (subsection === "transaction" || subsection === "history" || subsection === "batch"))
      ? `${section}/${subsection}` : section;
  return <WorkspaceMenu lang={lang} active={active} close={close} />;
}

function NewAnalysisLink({ lang }: { lang: Lang }) {
  const [section] = useSelectedLayoutSegments();
  if (section === "account" || section === "analysis") return null;
  return <Link href={href("/analysis/wallet", lang)} className="hidden h-11 items-center gap-2 rounded-lg border border-rule px-3 text-sm font-semibold hover:border-brand sm:inline-flex">
    <Plus size={16} aria-hidden />{lang === "ru" ? "Новый анализ" : "New analysis"}
  </Link>;
}

export function WorkspaceShell({ children, lang, alerts }: { alerts?: ReactNode; children: ReactNode; lang: Lang }) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const ru = lang === "ru";
  const home = href("/account", lang);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 64rem)");
    const closeOnDesktop = () => { if (desktop.matches && dialog?.open) dialog.close(); };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, [dialog]);

  function openMenu() {
    if (!dialog || dialog.open) return;
    dialog.showModal();
    setMenuOpen(true);
  }

  return <div className="flex flex-1 flex-col lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)] lg:items-start">
    <a href="#workspace-content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-brand focus:p-3 focus:text-brand-ink">
      {ru ? "К содержимому" : "Skip to content"}
    </a>
    <aside className="sticky top-0 hidden h-dvh overflow-y-auto border-r border-rule bg-surface px-3 pb-4 lg:block">
      <Link href={home} className="flex h-16 items-center gap-2.5 px-3 text-base font-semibold">
        <Mark />Wallet Checker
      </Link>
      <Suspense fallback={<WorkspaceMenu lang={lang} />}><ActiveWorkspaceMenu lang={lang} /></Suspense>
    </aside>
    <div className="flex min-w-0 flex-1 flex-col self-stretch">
      <header className="sticky top-0 z-30 flex min-h-16 items-center justify-between gap-2 border-b border-rule bg-paper/95 px-3 backdrop-blur-sm sm:px-7 lg:justify-start">
        <div className="flex min-w-0 items-center gap-2 lg:hidden">
          <button type="button" aria-label={ru ? "Открыть меню кабинета" : "Open workspace menu"} aria-controls="workspace-menu" aria-expanded={menuOpen} disabled={!dialog}
            onClick={openMenu} className="grid size-11 shrink-0 place-items-center rounded-lg border border-rule hover:bg-surface-2 disabled:opacity-50">
            <Menu size={20} aria-hidden />
          </button>
          <Link href={home} className="flex min-w-0 items-center gap-2 text-sm font-semibold"><Mark size={18} /><span className="truncate">Wallet Checker</span></Link>
        </div>
        <WorkspaceSearchLink lang={lang} />
        <div className="flex shrink-0 items-center gap-2 lg:ml-auto">
          <Suspense><NewAnalysisLink lang={lang} /></Suspense>
          {alerts}
          <LangSwitch lang={lang} />
        </div>
      </header>
      <div id="workspace-content" tabIndex={-1} className="flex min-w-0 flex-1 scroll-mt-16 flex-col outline-none">{children}</div>
    </div>
    <dialog ref={setDialog} id="workspace-menu" aria-labelledby="workspace-menu-title" onClose={() => setMenuOpen(false)}
      className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-[min(20rem,calc(100%-2rem))] max-w-none overflow-y-auto border-r border-rule bg-surface px-4 pb-5 text-ink backdrop:bg-black/60">
      <div className="flex min-h-16 items-center justify-between gap-2">
        <h2 id="workspace-menu-title" className="font-semibold">{ru ? "Кабинет" : "Workspace"}</h2>
        <button type="button" aria-label={ru ? "Закрыть меню кабинета" : "Close workspace menu"}
          onClick={() => dialog?.close()} className="grid size-11 place-items-center rounded-lg border border-rule hover:bg-surface-2"><X size={18} aria-hidden /></button>
      </div>
      <Suspense fallback={<WorkspaceMenu lang={lang} close={() => dialog?.close()} />}>
        <ActiveWorkspaceMenu lang={lang} close={() => dialog?.close()} />
      </Suspense>
    </dialog>
  </div>;
}
