"use client";

import { useEffect, useState } from "react";
import { rememberCheck } from "@/components/RecentChecks";
import { ReportInvestigationLinks } from "@/components/ReportInvestigationLinks";
import { getDict, href, type Lang } from "@/lib/i18n";
import type { RiskLevel } from "@/lib/risk/types";

/**
 * Главные действия с отчётом — рядом с вердиктом:
 * скачать PDF, поделиться ссылкой, проверить заново.
 * Заодно запоминает проверку в истории этого браузера.
 */
export function ReportActions({ checkId, address, level, verdict, lang, complete }: { checkId: string; address: string; level: RiskLevel; verdict: string; lang: Lang; complete: boolean }) {
  const d = getDict(lang);
  const [shared, setShared] = useState<"idle" | "copied">("idle");

  useEffect(() => {
    if (complete) rememberCheck({ address, level, verdict, at: Date.now() });
    document.title = `${d.report.tabTitle(complete ? d.level[level] : d.verdict.insufficient, `${address.slice(0, 6)}…${address.slice(-4)}`)} — ${d.site.name}`;
  }, [address, level, verdict, d, complete]);

  async function share() {
    const url = `${window.location.origin}${href(`/report/${checkId}`, lang)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: d.report.actions.shareTitle, text: verdict, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setShared("copied");
      setTimeout(() => setShared("idle"), 1800);
    } catch {
      /* пользователь закрыл окно «поделиться» — ничего не делаем */
    }
  }

  const btn = "inline-flex h-11 items-center justify-center rounded-lg px-4 text-sm font-medium transition-colors";

  return (
    <div className="flex flex-wrap gap-2">
      <ReportInvestigationLinks lang={lang} source={{ kind: "check", id: checkId }} />
      <a href={href(`/report/${checkId}/pdf`, lang)} download className={`${btn} bg-brand text-brand-ink hover:bg-brand/85`}>
        {d.report.actions.pdf}
      </a>
      <button type="button" onClick={share} className={`${btn} border border-rule bg-paper/40 hover:bg-paper/70`}>
        {shared === "copied" ? d.report.actions.shared : d.report.actions.share}
      </button>
      <a href={href(`/report/${address}?fresh=1`, lang)} className={`${btn} text-ink-soft hover:text-ink`}>
        {d.report.actions.recheck}
      </a>
      <a href={href(`/entities?address=${encodeURIComponent(address)}`, lang)} className={`${btn} border border-rule hover:border-brand`}>
        {lang === "ru" ? "Метки адреса" : "Address labels"}
      </a>
    </div>
  );
}
