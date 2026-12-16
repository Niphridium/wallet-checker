"use client";

import { useEffect, useState } from "react";
import { rememberCheck } from "@/components/RecentChecks";
import { ReportOwnerActions } from "@/components/ReportOwnerActions";
import { Button, buttonClass } from "@/components/ui/Button";
import { getDict, href, type Lang } from "@/lib/i18n";
import { reportTabTitle } from "@/lib/i18n/report";
import type { RiskLevel, VerdictCode } from "@/lib/risk/types";
import { useBrowserSession } from "@/lib/storage/use-session";

type Props = {
  checkId: string; address: string; level: RiskLevel; verdict: string; verdictCode: VerdictCode; lang: Lang; complete: boolean;
  /** Есть, когда подключено хранилище: тогда владелец с сессией получает меню «Ещё». */
  url?: string; publicKey?: string;
};

/**
 * Три кнопки: «Скачать PDF», «Ссылка на отчёт» и «Проверить заново». У владельца с сессией третья — меню «Ещё»
 * («Проверить заново» в нём первым пунктом), чтобы рядом не стояло больше трёх кнопок.
 * Заодно запоминает проверку в истории этого браузера и ставит заголовок вкладки.
 */
export function ReportActions({ checkId, address, level, verdict, verdictCode, lang, complete, url, publicKey }: Props) {
  const a = getDict(lang).report.actions;
  const session = useBrowserSession(url, publicKey);
  const [copied, setCopied] = useState(false);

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

  const recheck = href(`/report/${address}?fresh=1`, lang);
  return (
    <div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <a href={href(`/report/${checkId}/pdf`, lang)} download className={buttonClass("primary")}>{a.pdf}</a>
        <Button onClick={() => void share()}>{a.share}</Button>
        {session && url && publicKey
          ? <ReportOwnerActions checkId={checkId} address={address} recheck={recheck} url={url} publicKey={publicKey} lang={lang} />
          : <a href={recheck} className={buttonClass("secondary")}>{a.recheck}</a>}
      </div>
      <p className="mt-3 text-sm text-ink-mute">
        {a.shareHint} <span role="status" className="font-medium text-ink">{copied ? a.shared : ""}</span>
      </p>
    </div>
  );
}
