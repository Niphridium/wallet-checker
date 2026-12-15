import { Suspense } from "react";
import { AddressHistory } from "@/components/AddressHistory";
import { langFrom } from "@/lib/i18n/params";

export const instant = false;

export default async function AddressHistoryPage({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <main className="mx-auto w-full max-w-5xl flex-1 px-5 py-10 sm:px-7">
    <h1 className="mb-5 mt-3 text-3xl font-semibold">{lang === "ru" ? "Где встречался адрес?" : "Where was this address seen?"}</h1>
    {url && publicKey
      ? <Suspense><AddressHistory url={url} publicKey={publicKey} lang={lang} /></Suspense>
      : <p>{lang === "ru" ? "Хранилище не подключено." : "Storage is not connected."}</p>}
  </main>;
}
