import { Suspense } from "react";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AddressEntities } from "@/components/AddressEntities";
import { SourceAnalysis } from "@/components/SourceAnalysis";
import { NewAnalysisForm } from "@/components/NewAnalysisForm";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice, WorkspaceTabs } from "@/components/WorkspacePage";
import { graphNav } from "@/programs/graph/nav";
import { navItem, navTitle } from "@/shared/nav";
import type { Metadata } from "next";
import { SavedTransactionAnalysis, TransactionAnalysisForm } from "@/components/TransactionAnalysisForm";
import { validateAddress } from "@/lib/chains/address";
import { analysisModes, analysisPurpose, reportModes } from "@/lib/analysis/modes";
import { langFrom } from "@/lib/i18n/params";
import type { Lang } from "@/lib/i18n";
import { parseTransactionLookup } from "@/lib/transactions/model";

type SearchParams = Promise<{ saved?: string | string[]; address?: string | string[]; chain?: string | string[]; tx?: string | string[] }>;
type AnalysisContentProps = { lang: Lang; url?: string; publicKey?: string; searchParams: SearchParams };

export function generateStaticParams() {
  return analysisModes.map(mode => ({ mode }));
}

export async function generateMetadata({ params }: { params: Promise<{ lang: string; mode: string }> }): Promise<Metadata> {
  const [{ mode }, lang] = await Promise.all([params, langFrom(params)]);
  const selected = analysisModes.find(value => value === mode);
  if (!selected) return {};
  const report = (reportModes as readonly string[]).includes(selected);
  return { title: navTitle(navItem(graphNav, report ? "reports" : "check"), lang, report ? "analyses" : selected) };
}

export default async function AnalysisModePage({ params, searchParams }: { params: Promise<{ lang: string; mode: string }>; searchParams: SearchParams }) {
  const [{ mode }, lang] = await Promise.all([params, langFrom(params)]);
  const selected = analysisModes.find(value => value === mode);
  if (!selected) notFound();
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const source = (reportModes as readonly string[]).includes(selected) ? selected as typeof reportModes[number] : undefined;
  const item = navItem(graphNav, source ? "reports" : "check");
  return <>
    <PageHeader title={item.label[lang]} purpose={analysisPurpose[selected][lang]} tabs={<WorkspaceTabs lang={lang} item={item} current={source ? "analyses" : selected} />} />
    {selected === "transaction" ? <Suspense><TransactionContent lang={lang} url={url} publicKey={publicKey} searchParams={searchParams} /></Suspense>
      : source ? url && publicKey
        ? <Suspense><SourceAnalysis mode={source} url={url} publicKey={publicKey} lang={lang} /></Suspense>
        : <StorageNotice lang={lang} />
      : selected === "sanctions"
      ? url && publicKey ? <AddressEntities url={url} publicKey={publicKey} lang={lang} address="" exactOnly />
        : <StorageNotice lang={lang} />
      : selected === "wallet" ? <Suspense><WalletContent lang={lang} url={url} publicKey={publicKey} searchParams={searchParams} /></Suspense>
        : <NewAnalysisForm mode="trace" lang={lang} url={url} publicKey={publicKey} />}
  </>;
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
