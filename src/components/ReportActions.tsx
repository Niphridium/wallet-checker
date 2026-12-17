"use client";

import { Download, Ellipsis, Link2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { rememberCheck } from "@/components/RecentChecks";
import { OwnerSheetSection } from "@/components/ReportOwnerActions";
import { Button, ButtonLink, buttonClass } from "@/components/ui/Button";
import { MoreMenu } from "@/components/ui/MoreMenu";
import { getDict, href, type Lang } from "@/lib/i18n";
import { reportTabTitle } from "@/lib/i18n/report";
import type { Chain, RiskLevel, VerdictCode } from "@/lib/risk/types";
import { useBrowserSession } from "@/lib/storage/use-session";

type Props = {
  checkId: string; address: string; chain: Chain; level: RiskLevel; verdict: string; verdictCode: VerdictCode; lang: Lang; complete: boolean;
  recheck: string; explorer: string;
  /** The last day of the snapshot link. */
  expires: string;
  /** Present when storage is set up: a signed-in owner gets the «Рабочее место» actions (strip on a computer, sheet on the phone). */
  url?: string; publicKey?: string;
};

/**
 * The report's actions. Computer: «Скачать PDF» across the card, «Скопировать ссылку» and, for a guest, «Ещё» («Проверить
 * заново», «Открыть в обозревателе»); the owner's «Ещё» is in the strip above the report. Phone: a bar fixed at the bottom with
 * «Скачать PDF» and «⋯», which opens a sheet with the other actions and, for the owner, «Рабочее место».
 * Also remembers the check in this browser's history and sets the tab title.
 */
export function ReportActions({ checkId, address, chain, level, verdict, verdictCode, lang, complete, recheck, explorer, expires, url, publicKey }: Props) {
  const a = getDict(lang).report.actions;
  const session = useBrowserSession(url, publicKey);
  const [copied, setCopied] = useState(false);
  const sheet = useRef<HTMLDialogElement>(null);
  const pdf = href(`/report/${checkId}/pdf`, lang);

  useEffect(() => {
    if (complete) rememberCheck({ address, level, verdict, at: Date.now() });
    document.title = reportTabTitle({ address, level, verdict: verdictCode }, lang);
  }, [address, level, verdict, verdictCode, lang, complete]);

  async function share() {
    const link = `${window.location.origin}${href(`/report/${checkId}`, lang)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: a.shareTitle, text: verdict, url: link });
        return;
      }
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 4000);
    } catch {
      /* окно «поделиться» закрыто или буфер недоступен — ничего не делаем */
    }
  }

  const expiry = <>{a.expires("")}<span className="type-meta">{expires}</span></>;
  return (
    <>
      <div className="grid gap-3 max-lg:hidden">
        <a href={pdf} download className={`${buttonClass("primary")} min-h-13 w-full`}><Download aria-hidden className="size-5" />{a.pdf}</a>
        <div className="flex gap-2">
          <Button size="sm" className="flex-1" onClick={() => void share()}><Link2 aria-hidden className="size-4.5" />{a.share}</Button>
          {session === null && (
            <MoreMenu label={a.more}>
              <ButtonLink variant="quiet" size="sm" href={recheck}>{a.recheck}</ButtonLink>
              <ButtonLink variant="quiet" size="sm" href={explorer} external>{a.explorer}<span aria-hidden>↗</span></ButtonLink>
            </MoreMenu>
          )}
        </div>
        <p className="type-small text-ink-soft">{expiry}</p>
        <p role="status" className="type-small font-semibold">{copied ? a.shared : ""}</p>
      </div>

      {/* Phone: the bar stays at the bottom; the page leaves room for it (layout.tsx). */}
      <div className="fixed inset-x-0 bottom-0 z-30 flex h-18 items-center gap-2 border-t border-rule bg-paper px-4 lg:hidden">
        <a href={pdf} download className={`${buttonClass("primary")} min-h-13 min-w-0 flex-1`}><Download aria-hidden className="size-5" />{a.pdf}</a>
        <Button aria-label={a.more} aria-haspopup="dialog" className="size-13 shrink-0 px-0" onClick={() => sheet.current?.showModal()}>
          <Ellipsis aria-hidden className="size-5" />
        </Button>
      </div>
      <dialog ref={sheet} aria-labelledby="report-sheet-title" onClick={(event) => { if (event.target === sheet.current) sheet.current?.close(); }}
        className="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[85dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-window bg-surface p-0 text-ink shadow-pop backdrop:bg-ink/40 lg:hidden">
        <div className="grid gap-3 px-4 pt-3 pb-6">
          <div className="flex items-center justify-between gap-3">
            <h2 id="report-sheet-title" className="type-h2">{a.title}</h2>
            <Button size="icon" variant="quiet" aria-label={a.close} onClick={() => sheet.current?.close()}><X aria-hidden className="size-5" /></Button>
          </div>
          <div className="grid [&>*]:w-full [&>*]:justify-start [&>*]:text-left">
            <Button variant="quiet" onClick={() => void share()}>{a.share}</Button>
            <a className={buttonClass("quiet")} href={recheck}>{a.recheck}</a>
            <a className={buttonClass("quiet")} href={href("/", lang)}>{a.other}</a>
            <a className={buttonClass("quiet")} href={explorer} target="_blank" rel="noreferrer">{a.explorer}<span aria-hidden>↗</span></a>
          </div>
          <p role="status" className="px-5 type-small font-semibold">{copied ? a.shared : ""}</p>
          <p className="px-5 type-small text-ink-soft">{expiry}</p>
          {session && url && publicKey && (
            <OwnerSheetSection checkId={checkId} address={address} chain={chain} url={url} publicKey={publicKey} lang={lang} />
          )}
        </div>
      </dialog>
    </>
  );
}
