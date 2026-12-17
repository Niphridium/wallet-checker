"use client";

import Link from "next/link";
import { useSelectedLayoutSegments } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Menu, X } from "lucide-react";
import { BrandMark, BrandName } from "@/components/ui/Brand";
import { Button, ButtonLink } from "@/components/ui/Button";
import { LangSwitch } from "@/components/ui/LangSwitch";
import { getDict, href, type Lang } from "@/lib/i18n";
import { NAV } from "@/lib/site/config";
import { useBrowserSession } from "@/lib/storage/use-session";

type Props = { lang: Lang; url?: string; publicKey?: string };

/**
 * Публичная шапка: полоса 56 px с линией снизу, содержимое в поле 1120 px. Слева знак и NEXUS, в центре четыре раздела, справа
 * RU / EN и «Войти» («Рабочее место», когда сессия есть). Уже 1024 px разделы и вход уходят в меню за кнопкой ☰.
 */
export function SiteHeader({ lang, url, publicKey }: Props) {
  const d = getDict(lang);
  const path = "/" + useSelectedLayoutSegments().join("/");
  const session = useBrowserSession(url, publicKey);
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Фокус был в меню — возвращаем его на кнопку, иначе он пропадёт вместе со спрятанным меню.
      if (menu.current?.contains(document.activeElement)) toggle.current?.focus();
      setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // "page" on the page itself; "true" inside its section, e.g. a guide article under the guide.
  const current = (target: string) => path === target ? "page" as const
    : target !== "/" && path.startsWith(`${target}/`) ? "true" as const : undefined;
  const account = session ? d.nav.workspace : d.nav.signIn;
  const close = () => setOpen(false);

  return (
    <header className="relative z-40 border-b border-rule bg-paper">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-50 focus:inline-flex focus:tap focus:items-center focus:rounded-field focus:bg-brand focus:px-4 focus:font-medium focus:text-brand-ink">
        {d.nav.skip}
      </a>
      <div className="mx-auto flex h-[calc(3.5rem-1px)] w-full max-w-site items-center justify-between gap-2 px-4 lg:grid lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <Link href={href("/", lang)} onClick={close} translate="no" className="flex tap w-fit shrink-0 items-center gap-2.5 text-lg text-ink">
          <BrandMark />
          <BrandName lang={lang} />
        </Link>
        <nav aria-label={d.nav.mainNav} className="hidden lg:block">
          <ul className="flex items-center gap-0.5">
            {NAV.map((item) => (
              <li key={item.href} className="flex">
                <Link href={href(item.href, lang)} aria-current={current(item.href)}
                  className="flex tap items-center whitespace-nowrap rounded-field px-3 text-sm font-medium text-ink-soft transition-colors duration-150 hover:text-ink aria-[current]:bg-surface-2 aria-[current]:text-ink">
                  {d.nav[item.key]}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex shrink-0 items-center justify-end gap-2">
          <LangSwitch lang={lang} />
          <ButtonLink href={href("/account", lang)} size="sm" className="max-lg:hidden">{account}</ButtonLink>
          <Button
            ref={toggle}
            size="icon"
            className="lg:hidden"
            aria-expanded={open}
            aria-controls={menuId}
            aria-label={open ? d.nav.menuClose : d.nav.menuOpen}
            onClick={() => setOpen((value) => !value)}
            icon={open ? <X aria-hidden className="size-5" /> : <Menu aria-hidden className="size-5" />}
          />
        </div>
      </div>
      <nav ref={menu} id={menuId} hidden={!open} aria-label={d.nav.mobileNav}
        className="absolute inset-x-4 top-full mt-2 rounded-md border border-rule bg-surface p-1 shadow-pop lg:hidden">
        <ul>
          {[...NAV.map((item) => ({ href: item.href, label: d.nav[item.key] })), { href: "/account", label: account }].map((item) => (
            <li key={item.href}>
              <Link href={href(item.href, lang)} onClick={close} aria-current={current(item.href)}
                className="flex tap items-center rounded-field px-3 font-medium text-ink transition-colors duration-150 hover:bg-surface-2 aria-[current]:bg-surface-2">
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}
