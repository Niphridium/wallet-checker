import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AddressEntities } from "@/components/AddressEntities";
import { AnalysisNavigation, analysisCopy, analysisModes } from "@/components/AnalysisNavigation";
import { SourceAnalysis } from "@/components/SourceAnalysis";
import { NewAnalysisForm } from "@/components/NewAnalysisForm";
import { SavedTransactionAnalysis, TransactionAnalysisForm } from "@/components/TransactionAnalysisForm";
import { validateAddress } from "@/lib/chains/address";
import { langFrom } from "@/lib/i18n/params";
import { href, type Lang } from "@/lib/i18n";
import { parseTransactionLookup } from "@/lib/transactions/model";

type SearchParams = Promise<{ saved?: string | string[]; address?: string | string[]; chain?: string | string[]; tx?: string | string[] }>;
type AnalysisContentProps = { lang: Lang; url?: string; publicKey?: string; searchParams: SearchParams };

export function generateStaticParams() {
  return analysisModes.map(mode => ({ mode }));
}

export default async function AnalysisModePage({ params, searchParams }: { params: Promise<{ lang: string; mode: string }>; searchParams: SearchParams }) {
  const [{ mode }, lang] = await Promise.all([params, langFrom(params)]);
  const selected = analysisModes.find(value => value === mode);
  if (!selected) notFound();
  const ru = lang === "ru";
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <main className="mx-auto w-full max-w-5xl flex-1 space-y-5 px-5 py-10 sm:px-7">
    <AnalysisNavigation lang={lang} current={selected} />
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold">{analysisCopy[selected][lang][0]}</h1>
        {selected === "wallet" && <Link className="rounded-lg border border-rule px-4 py-2 text-sm hover:border-brand"
          href={href("/analysis/history?kind=wallet", lang)}>{ru ? "История проверок" : "Wallet history"}</Link>}
      </div>
      <p className="mt-2 text-sm text-ink-soft">{analysisCopy[selected][lang][1]}</p>
    </div>
    {selected === "transaction" ? <Suspense><TransactionContent lang={lang} url={url} publicKey={publicKey} searchParams={searchParams} /></Suspense>
      : (selected === "fund-sources" || selected === "fund-destinations" || selected === "coinjoin") ? url && publicKey
        ? <Suspense><SourceAnalysis mode={selected} url={url} publicKey={publicKey} lang={lang} /></Suspense>
        : <p>{ru ? "Хранилище не подключено." : "Storage is not connected."}</p>
      : selected === "sanctions"
      ? url && publicKey ? <AddressEntities url={url} publicKey={publicKey} lang={lang} address="" exactOnly />
        : <p>{ru ? "Хранилище не подключено." : "Storage is not connected."}</p>
      : selected === "wallet" ? <Suspense><WalletContent lang={lang} url={url} publicKey={publicKey} searchParams={searchParams} /></Suspense>
        : <NewAnalysisForm mode="trace" lang={lang} url={url} publicKey={publicKey} />}
  </main>;
}

async function WalletContent({ lang, url, publicKey, searchParams }: AnalysisContentProps) {
  const { address } = await searchParams;
  const wallet = typeof address === "string" && address.length <= 100 ? await validateAddress(address) : undefined;
  const initialAddress = wallet?.ok ? wallet.address : undefined;
  return <NewAnalysisForm key={initialAddress ?? ""} mode="wallet" lang={lang} url={url} publicKey={publicKey} initialAddress={initialAddress} />;
}

async function TransactionContent({ lang, url, publicKey, searchParams }: AnalysisContentProps) {
  const { saved, chain, tx } = await searchParams;
  if (saved === undefined) {
    const initial = parseTransactionLookup(chain, tx);
    return <TransactionAnalysisForm key={initial ? `${initial.chain}:${initial.hash}` : ""} lang={lang} url={url} publicKey={publicKey} initial={initial} />;
  }
  const id = z.uuid().safeParse(saved).data;
  return id && url && publicKey ? <SavedTransactionAnalysis lang={lang} url={url} publicKey={publicKey} id={id} />
    : <p role="status">{lang === "ru" ? "Сохранённая транзакция недоступна." : "Saved transaction is unavailable."}</p>;
}
