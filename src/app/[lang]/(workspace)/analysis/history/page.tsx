import { connection } from "next/server";
import { Suspense } from "react";
import { AnalysisHistory } from "@/components/AnalysisHistory";
import { langFrom } from "@/lib/i18n/params";
import type { Lang } from "@/lib/i18n";

export default async function HistoryPage({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  return <main className="mx-auto w-full max-w-5xl flex-1 space-y-5 px-4 py-7 sm:px-7">
    <h1 className="text-3xl font-semibold">{lang === "ru" ? "История анализов" : "Analysis history"}</h1>
    <Suspense><HistoryContent lang={lang} /></Suspense>
  </main>;
}

async function HistoryContent({ lang }: { lang: Lang }) {
  await connection();
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return url && publicKey ? <AnalysisHistory lang={lang} url={url} publicKey={publicKey} />
    : <p>{lang === "ru" ? "Хранилище анализов не подключено." : "Analysis storage is not connected."}</p>;
}
