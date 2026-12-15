import { Suspense } from "react";
import { z } from "zod";
import { SavedRiskReports } from "@/components/SavedRiskReports";
import { langFrom } from "@/lib/i18n/params";
import type { Lang } from "@/lib/i18n";
import type { Chain } from "@/lib/risk/types";
import { normalizeTransactionHash } from "@/lib/transactions/model";

type SearchParams = Promise<{ chain?: string | string[]; tx?: string | string[]; report?: string | string[] }>;

export default async function RiskReportsPage({ params, searchParams }: { params: Promise<{ lang: string }>; searchParams: SearchParams }) {
  const lang = await langFrom(params);
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <main className="mx-auto w-full max-w-5xl flex-1 px-5 py-10 sm:px-7">
    <h1 className="mb-3 mt-3 text-3xl font-semibold">{lang === "ru" ? "Отчёт о риске" : "Risk report"}</h1>
    <p className="mb-6 text-sm text-ink-soft">{lang === "ru"
      ? "Поиск по вашим сохранённым отчётам и транзакциям внутри них."
      : "Search your saved reports and the transactions they contain."}</p>
    {url && publicKey
      ? <Suspense><ReportSearchPage url={url} publicKey={publicKey} lang={lang} searchParams={searchParams} /></Suspense>
      : <p>{lang === "ru" ? "Хранилище отчётов не подключено." : "Report storage is not connected."}</p>}
  </main>;
}

async function ReportSearchPage({ url, publicKey, lang, searchParams }: {
  url: string; publicKey: string; lang: Lang; searchParams: SearchParams;
}) {
  const { chain, tx, report } = await searchParams;
  const hash = typeof tx === "string" ? normalizeTransactionHash(tx) : null;
  const initial: { chain: Chain; hash: string } | undefined =
    hash && (chain === "tron" || chain === "bitcoin") ? { chain, hash } : undefined;
  return <SavedRiskReports url={url} publicKey={publicKey} lang={lang} initial={initial} reportId={z.uuid().safeParse(report).data} />;
}
