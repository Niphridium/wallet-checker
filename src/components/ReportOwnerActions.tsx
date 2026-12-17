"use client";

import { ChevronDown, Ellipsis, Eye, Network } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { usePersonalMatches } from "@/components/PersonalMatches";
import { SaveStatus, useSaveReport } from "@/components/SaveReport";
import { WalletBlockAction } from "@/components/WalletBlockAction";
import { Button, buttonClass } from "@/components/ui/Button";
import { LiquidMark } from "@/components/ui/LiquidMark";
import { reportSourceQuery } from "@/lib/cases/report-source";
import { getDict, href, type Lang } from "@/lib/i18n";
import type { Chain } from "@/lib/risk/types";
import { useBrowserSession } from "@/lib/storage/use-session";
import { shortAddr } from "@/shared/short-addr";

type Props = { checkId: string; address: string; chain: Chain; recheck: string; explorer: string; url: string; publicKey: string; lang: Lang };
type Match = NonNullable<ReturnType<typeof usePersonalMatches>["matches"]>[number];

/** Rows of the menu and of the sheet: quiet, full width, text from the left; the WalletBlockAction link and button look the same. */
const ROW = "[&>a]:w-full [&>a]:justify-start [&>a]:text-left [&>a]:font-medium [&>a]:text-ink [&>a]:no-underline [&>a]:hover:bg-surface-2 "
  + "[&>button]:w-full [&>button]:justify-start [&>button]:border-transparent [&>button]:bg-transparent [&>button]:text-left [&>button]:font-medium "
  + "[&>button]:text-ink [&>button]:hover:bg-surface-2 [&>button_span]:justify-start";
/** The menu: rows of the usual target size, 14 px text. */
const MENU_ROW = `${ROW} [&>a]:tap [&>a]:px-3 [&>a]:text-sm [&>button]:tap [&>button]:px-3 [&>button]:text-sm`;
/** The phone sheet: 48 px rows, 15 px text, as the sheet's other rows. */
const SHEET_ROW = `${ROW} [&>a]:min-h-12 [&>a]:px-5 [&>a]:text-md [&>button]:min-h-12 [&>button]:px-5 [&>button]:text-md`;

/** Menu rows only; the fields of the blocklist window (a <dialog> inside the menu) are not among them. */
const menuItems = (root: HTMLElement | null) => [...(root?.querySelectorAll<HTMLElement>("[data-menu] a[href], [data-menu] button:not(:disabled)") ?? [])]
  .filter((item) => !item.closest("dialog"));

/**
 * The «Рабочее место» strip above the report (a computer; the phone has the same in the «⋯» sheet, OwnerSheetSection):
 * the owner's own label of the address, «Сохранить», «Открыть в графе» and the one «Ещё» of the screen, which also holds the
 * guest's «Проверить заново» and «Открыть в обозревателе». Nothing without a session.
 */
export function ReportOwnerActions(props: Props) {
  const { checkId, url, publicKey, lang } = props;
  const o = getDict(lang).report.owner;
  const session = useBrowserSession(url, publicKey);
  const save = useSaveReport(checkId, url, publicKey, lang);
  if (!session) return null;
  return (
    <aside aria-label={o.strip} className="mt-1 mb-2 grid gap-1.5 max-lg:hidden">
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-card border border-rule bg-surface p-2 pl-3">
        <div className="flex min-w-0 flex-1 basis-105 items-center gap-3">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-field bg-surface-2 text-ink-soft"><Eye className="size-4.5" /></span>
          <div className="grid min-w-0 gap-0.5">
            <p className="type-kicker">{o.strip}</p>
            <MatchNote checkId={checkId} url={url} publicKey={publicKey} lang={lang} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={!!save.pending} loading={save.pending === "save"} loadingLabel={o.saving} onClick={() => void save.run("save")}
            icon={<LiquidMark filled={!!save.savedId} />}>
            {o.save}
          </Button>
          <a href={href(`/graphs/new?${reportSourceQuery({ kind: "check", id: checkId })}`, lang)} className={buttonClass("secondary", "sm")}>
            <Network aria-hidden className="size-4.5" />{o.graph}
          </a>
          <OwnerMenu {...props} onMonitor={() => void save.run("monitor")} monitoring={save.pending === "monitor"} />
        </div>
      </div>
      <div className="px-4"><SaveStatus state={save} lang={lang} /></div>
    </aside>
  );
}

/** «Рабочее место» in the phone's «⋯» sheet: the same note and actions as the strip, as rows. */
export function OwnerSheetSection({ checkId, address, chain, url, publicKey, lang }: Omit<Props, "recheck" | "explorer">) {
  const o = getDict(lang).report.owner;
  const save = useSaveReport(checkId, url, publicKey, lang);
  return (
    <section aria-labelledby="sheet-owner-title" className="grid gap-2 border-t border-rule pt-4">
      <h3 id="sheet-owner-title" className="type-kicker px-5">{o.strip}</h3>
      <div className="px-5"><MatchNote checkId={checkId} url={url} publicKey={publicKey} lang={lang} /></div>
      <div className={`grid ${SHEET_ROW}`}>
        <Button variant="quiet" disabled={!!save.pending} loading={save.pending === "save"} loadingLabel={o.saving} onClick={() => void save.run("save")}
          icon={<LiquidMark filled={!!save.savedId} />}>
          {o.save}
        </Button>
        <a href={href(`/graphs/new?${reportSourceQuery({ kind: "check", id: checkId })}`, lang)} className={buttonClass("quiet")}>{o.graph}</a>
        <OwnerItems checkId={checkId} address={address} chain={chain} url={url} publicKey={publicKey} lang={lang}
          onMonitor={() => void save.run("monitor")} monitoring={save.pending === "monitor"} />
      </div>
      <div className="px-5"><SaveStatus state={save} lang={lang} /></div>
    </section>
  );
}

type ItemProps = Omit<Props, "recheck" | "explorer"> & { onMonitor: () => void; monitoring: boolean };

/** The owner's actions on the address: case, radar, blocklist, where it was seen, fund sources and destinations, XLSX. */
function OwnerItems({ checkId, address, chain, url, publicKey, lang, onMonitor, monitoring }: ItemProps) {
  const o = getDict(lang).report.owner;
  const place = new URLSearchParams({ chain, address }).toString();
  const item = buttonClass("quiet");
  return (
    <>
      <a className={item} href={href(`/cases?${reportSourceQuery({ kind: "check", id: checkId })}`, lang)}>{o.cases}</a>
      <Button variant="quiet" disabled={monitoring} loading={monitoring} loadingLabel={o.monitoring} onClick={onMonitor}>{o.monitor}</Button>
      {/* «Где встречался адрес? ↗» and «В блок-лист» (its window stays open over the menu). */}
      <WalletBlockAction key={address} address={address} lang={lang} url={url} publicKey={publicKey} />
      <a className={item} href={href(`/analysis/fund-sources?${place}`, lang)}>{o.sources}</a>
      <a className={item} href={href(`/analysis/fund-destinations?${place}`, lang)}>{o.destinations}</a>
      <a className={item} href={href(`/report/${checkId}/xlsx`, lang)} download>{o.xlsx}</a>
    </>
  );
}

/**
 * The strip's «Ещё». Not a <details>: the blocklist window inside must stay open when the menu takes a click. Enter and
 * space open it, Esc closes and returns focus, arrows, Home and End move between rows; a press or focus outside closes it.
 */
function OwnerMenu({ recheck, explorer, ...props }: Props & { onMonitor: () => void; monitoring: boolean }) {
  const a = getDict(props.lang).report.actions;
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const focusOnOpen = useRef<"first" | "last" | undefined>(undefined);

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
      <Button ref={trigger} size="sm" aria-expanded={open} aria-controls={menuId} onClick={() => setOpen((value) => !value)}>
        <Ellipsis aria-hidden className="size-5" />{a.more}
        <ChevronDown aria-hidden className={`size-4 shrink-0 motion-safe:transition-transform motion-safe:duration-150 ${open ? "rotate-180" : ""}`} />
      </Button>
      {/* wc-pop: the list grows from its button (motion.css, 7); the origin is about the middle of «⋯ Ещё». */}
      <div id={menuId} data-menu hidden={!open}
        className={`wc-pop absolute top-full right-0 z-40 mt-2 grid w-72 origin-[calc(100%-3.5rem)_0] gap-0.5 rounded-md border border-rule bg-surface p-1.5 shadow-pop ${MENU_ROW}`}>
        <OwnerItems {...props} />
        <hr className="my-1 border-rule" />
        <a className={buttonClass("quiet")} href={recheck}>{a.recheck}</a>
        <a className={buttonClass("quiet")} href={explorer} target="_blank" rel="noreferrer">{a.explorer}<span aria-hidden>↗</span></a>
      </div>
    </div>
  );
}

/** «Касса-7 · в вашем списке „Наблюдаю“ — видно только вам, на балл не влияет», with every match one step away. */
function MatchNote({ checkId, url, publicKey, lang }: { checkId: string; url: string; publicKey: string; lang: Lang }) {
  const o = getDict(lang).report.owner;
  const { matches, error } = usePersonalMatches(checkId, url, publicKey);
  if (error) return <p className="text-sm text-warn-text">{o.matchesFailed}</p>;
  if (!matches) return <p role="status" className="text-sm text-ink-soft">{o.matchesLoading}</p>;
  if (!matches.length) return <p className="text-sm">{o.noMatches}</p>;
  const own = matches.find((m) => m.scope === "address");
  return (
    <div className="grid gap-1 text-sm">
      <p className="text-pretty">
        {own ? <><MatchName match={own} lang={lang} /> — {o.privateNote}</> : <>{o.allMatches}: {matches.length} — {o.privateNote}</>}
      </p>
      {(matches.length > 1 || !own) && (
        <details className="group">
          <summary className="inline-flex tap cursor-pointer list-none items-center gap-1 font-medium [&::-webkit-details-marker]:hidden">
            {o.allMatches} <span className="font-medium text-ink-soft tabular-nums">({matches.length})</span>
            <ChevronDown aria-hidden className="size-4 group-open:rotate-180 motion-safe:transition-transform" />
          </summary>
          <ul className="grid gap-2 pb-2">
            {matches.map((m) => (
              <li key={(m.listId ?? "") + m.address}>
                <p><MatchName match={m} lang={lang} /></p>
                <p translate="no" className="type-meta break-all text-ink-soft">{m.address}</p>
                {m.source && <p className="break-words text-ink-soft">{m.source}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** A named list's entry: its reason in bold and the list; a personal label: the label and its kind. */
function MatchName({ match: m, lang }: { match: Match; lang: Lang }) {
  const o = getDict(lang).report.owner;
  const ru = lang === "ru";
  if (m.listId) return <><strong className="font-semibold">{m.reason || shortAddr(m.address)}</strong> · {o.matchList(m.label)}</>;
  const kind = m.category === "blacklist" ? (ru ? "личный чёрный список" : "personal blacklist")
    : m.category === "custom" ? (ru ? "пользовательский список" : "custom list") : (ru ? "доверенный адрес" : "trusted address");
  return <><strong className="font-semibold">{m.label}</strong> · {kind}{m.reason ? ` · ${m.reason}` : ""}</>;
}
