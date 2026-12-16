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
 * Публичная шапка: знак и имя, четыре раздела, язык и «Войти» («Рабочее место», когда сессия есть).
 * Уже 1024 px разделы и вход уходят в меню за кнопкой 44 px. Высота шапки постоянная.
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
    <header className="sticky top-0 z-40 border-b border-rule bg-surface">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded focus:border focus:border-ink focus:bg-surface focus:px-4">
        {d.nav.skip}
      </a>
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-6 px-5 sm:px-7">
        <Link href={href("/", lang)} onClick={close} translate="no" className="flex min-h-11 items-center gap-2 text-lg font-semibold text-ink">
          <BrandMark size={24} />
          <BrandName lang={lang} />
        </Link>
        <nav aria-label={d.nav.mainNav} className="hidden h-full lg:flex">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={href(item.href, lang)}
              aria-current={current(item.href)}
              className="relative inline-flex min-w-11 items-center justify-center px-3 text-ink-soft transition-colors duration-150 after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-accent after:opacity-0 hover:text-ink aria-[current]:text-ink aria-[current]:after:opacity-100"
            >
              {d.nav[item.key]}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <LangSwitch lang={lang} />
          <ButtonLink href={href("/account", lang)} variant="quiet" className="max-lg:hidden">{account}</ButtonLink>
          <Button
            ref={toggle}
            variant="quiet"
            size="sm"
            className="w-11 lg:hidden"
            aria-expanded={open}
            aria-controls={menuId}
            aria-label={open ? d.nav.menuClose : d.nav.menuOpen}
            onClick={() => setOpen((value) => !value)}
            icon={open ? <X aria-hidden className="size-5" /> : <Menu aria-hidden className="size-5" />}
          />
        </div>
      </div>
      <nav ref={menu} id={menuId} hidden={!open} aria-label={d.nav.mobileNav} className="border-t border-rule px-5 py-2 sm:px-7 lg:hidden">
        <ul>
          {[...NAV.map((item) => ({ href: item.href, label: d.nav[item.key] })), { href: "/account", label: account }].map((item) => (
            <li key={item.href}>
              <Link
                href={href(item.href, lang)}
                onClick={close}
                aria-current={current(item.href)}
                className="flex min-h-11 items-center border-l-2 border-transparent px-3 text-ink-soft transition-colors duration-150 hover:text-ink aria-[current]:border-accent aria-[current]:text-ink"
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}
