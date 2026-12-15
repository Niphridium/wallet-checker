import { z } from "zod";
import { Suspense } from "react";
import { PersonalListsPanel } from "@/components/PersonalListsPanel";
import { validateAddress } from "@/lib/chains/address";
import type { Lang } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";

type SearchParams = Promise<{ entry?: string | string[]; address?: string | string[] }>;

export default async function ListsPage({ params, searchParams }: {
  params: Promise<{ lang: string }>;
  searchParams: SearchParams;
}) {
  const lang = await langFrom(params);
  return <main className="mx-auto w-full max-w-7xl flex-1 space-y-5 px-4 py-6 sm:px-7 sm:py-8">
    <h1 className="text-3xl font-semibold">{lang === "ru" ? "Личные списки" : "Personal lists"}</h1>
    <Suspense><ListsContent lang={lang} searchParams={searchParams} /></Suspense>
  </main>;
}

async function ListsContent({ lang, searchParams }: { lang: Lang; searchParams: SearchParams }) {
  const query = await searchParams;
  const entry = z.uuid().safeParse(query.entry).data;
  const wallet = !entry && typeof query.address === "string" && query.address.length <= 100 ? await validateAddress(query.address) : undefined;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return url && publicKey ? <PersonalListsPanel url={url} publicKey={publicKey} lang={lang} entryId={entry} initialAddress={wallet?.ok ? wallet.address : undefined} />
    : <p>{lang === "ru" ? "Хранилище не подключено." : "Storage is not connected."}</p>;
}
