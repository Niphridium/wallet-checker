"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { SaveReport, menuItemClass } from "@/components/SaveReport";
import { WalletBlockAction } from "@/components/WalletBlockAction";
import { Button } from "@/components/ui/Button";
import { reportSourceQuery } from "@/lib/cases/report-source";
import { getDict, href, type Lang } from "@/lib/i18n";

type Props = { checkId: string; address: string; recheck: string; url: string; publicKey: string; lang: Lang };

/** Пункты меню; поля окна блок-листа (<dialog>) в их число не входят. */
const menuItems = (root: HTMLElement | null) => [...(root?.querySelectorAll<HTMLElement>("[data-menu] a[href], [data-menu] button:not(:disabled)") ?? [])]
  .filter((item) => !item.closest("dialog"));

/**
 * Меню «Ещё» владельца отчёта. Enter и пробел открывают, Esc закрывает и возвращает фокус на кнопку,
 * стрелки, Home и End ходят по пунктам. Нажатие или фокус вне меню закрывают его.
 */
export function ReportOwnerActions({ checkId, address, recheck, url, publicKey, lang }: Props) {
  const r = getDict(lang).report;
  const o = r.owner;
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const focusOnOpen = useRef<"first" | "last" | undefined>(undefined);
  const query = reportSourceQuery({ kind: "check", id: checkId });

  useEffect(() => {
    if (!open) return;
    if (focusOnOpen.current) {
      const list = menuItems(root.current);
      (focusOnOpen.current === "first" ? list[0] : list.at(-1))?.focus();
      focusOnOpen.current = undefined;
    }
    const outside = (event: Event) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    if (!open) {
      focusOnOpen.current = event.key === "ArrowUp" || event.key === "End" ? "last" : "first";
      setOpen(true);
      return;
    }
    const list = menuItems(root.current);
    const current = list.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? list.length - 1
      : event.key === "ArrowDown" ? (current + 1) % list.length : (current - 1 + list.length) % list.length;
    list[next]?.focus();
  }

  return (
    <div ref={root} className="relative" onKeyDown={onKeyDown}>
      <Button ref={trigger} aria-expanded={open} aria-controls={menuId} onClick={() => setOpen((value) => !value)} className="w-full sm:w-auto">
        {r.actions.more}
        <ChevronDown aria-hidden className={`size-4 shrink-0 motion-safe:transition-transform motion-safe:duration-150${open ? " rotate-180" : ""}`} />
      </Button>
      <div id={menuId} data-menu hidden={!open}
        className="absolute inset-x-0 top-full z-30 mt-2 grid rounded-md border border-rule bg-surface p-1 shadow-pop sm:right-auto sm:w-80">
        <a className={menuItemClass} href={recheck}>{r.actions.recheck}</a>
        <SaveReport checkId={checkId} url={url} publicKey={publicKey} lang={lang} />
        <a className={menuItemClass} href={href(`/graphs/new?${query}`, lang)}>{o.graph}</a>
        <a className={menuItemClass} href={href(`/cases?${query}`, lang)}>{o.cases}</a>
        <a className={menuItemClass} href={href(`/entities?address=${encodeURIComponent(address)}`, lang)}>{o.labels}</a>
        <a className={menuItemClass} href={href("/account", lang)}>{o.reports}</a>
        {/* WalletBlockAction (проход 3): ссылка «Где встречался адрес» и кнопка окна блок-листа — те же пункты меню по виду. */}
        <div className="mt-1 grid border-t border-rule pt-1 [&>a]:min-h-11 [&>a]:w-full [&>a]:rounded [&>a]:px-5 [&>a]:text-base [&>a]:no-underline [&>a]:hover:bg-surface-2 [&>button]:w-full [&>button]:justify-start [&>button]:border-transparent [&>button]:bg-transparent [&>button]:px-5 [&>button]:text-base [&>button]:text-brand [&>button]:hover:border-transparent [&>button]:hover:bg-surface-2">
          <WalletBlockAction key={address} address={address} lang={lang} url={url} publicKey={publicKey} />
        </div>
      </div>
    </div>
  );
}
