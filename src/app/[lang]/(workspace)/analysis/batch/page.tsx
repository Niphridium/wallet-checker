import { Suspense } from "react";
import { z } from "zod";
import { BatchChecks } from "@/components/BatchChecks";
import { langFrom } from "@/lib/i18n/params";
import type { Lang } from "@/lib/i18n";

type SearchParams = Promise<{ batch?: string | string[] }>;

export default async function BatchPage({ params, searchParams }: { params: Promise<{ lang: string }>; searchParams: SearchParams }) {
  const lang = await langFrom(params);
  return <main className="mx-auto w-full max-w-5xl flex-1 space-y-5 px-4 py-7 sm:px-7">
    <div>
      <h1 className="text-3xl font-semibold">{lang === "ru" ? "Пакетная проверка" : "Batch checks"}</h1>
      <p className="mt-2 text-sm text-ink-soft">{lang === "ru"
        ? "Проверяем адреса по OFAC SDN и данным блокчейна, для TRON также проверяем блокировку USDT."
        : "Checks use OFAC SDN and blockchain data, plus USDT freeze status for TRON."}</p>
    </div>
    <Suspense><BatchContent lang={lang} searchParams={searchParams} /></Suspense>
  </main>;
}

async function BatchContent({ lang, searchParams }: { lang: Lang; searchParams: SearchParams }) {
  const { batch } = await searchParams;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return url && publicKey ? <BatchChecks lang={lang} url={url} publicKey={publicKey} id={z.uuid().safeParse(batch).data} />
    : <p>{lang === "ru" ? "Хранилище проверок не подключено." : "Check storage is not connected."}</p>;
}
