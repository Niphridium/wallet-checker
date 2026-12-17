import { Suspense } from "react";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AddressEntities } from "@/components/AddressEntities";
import { SourceAnalysis } from "@/components/SourceAnalysis";
import { NewAnalysisForm } from "@/components/NewAnalysisForm";
import { SmartCheckField, SmartCheckPage } from "@/components/SmartCheckField";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice, WorkspaceTabs } from "@/components/WorkspacePage";
import { graphNav } from "@/programs/graph/nav";
import { navItem, navTitle } from "@/shared/nav";
import type { Metadata } from "next";
import { SavedTransactionAnalysis, TransactionAnalysisForm } from "@/components/TransactionAnalysisForm";
import { validateAddress } from "@/lib/chains/address";
import { analysisModes, analysisPurpose, checkPageTitle, isReportMode } from "@/lib/analysis/modes";
import { href, type Lang } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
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
  const report = isReportMode(selected);
  return { title: navTitle(navItem(graphNav, report ? "reports" : "check"), lang, report ? "analyses" : selected) };
}

export default async function AnalysisModePage({ params, searchParams }: { params: Promise<{ lang: string; mode: string }>; searchParams: SearchParams }) {
  const [{ mode }, lang] = await Promise.all([params, langFrom(params)]);
  const selected = analysisModes.find(value => value === mode);
  if (!selected) notFound();
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (isReportMode(selected)) {
    const item = navItem(graphNav, "reports");
    return <>
      <PageHeader title={item.label[lang]} purpose={analysisPurpose[selected][lang]} tabs={<WorkspaceTabs lang={lang} item={item} current="analyses" />} />
      {url && publicKey ? <Suspense><SourceAnalysis mode={selected} url={url} publicKey={publicKey} lang={lang} /></Suspense> : <StorageNotice lang={lang} />}
    </>;
  }
  if (selected === "wallet") return <>
    <PageHeader title={navItem(graphNav, "check").label[lang]} purpose={analysisPurpose.wallet[lang]} />
    <Suspense><WalletContent lang={lang} url={url} publicKey={publicKey} searchParams={searchParams} /></Suspense>
  </>;
  return <>
    <PageHeader title={checkPageTitle[selected][lang]} purpose={analysisPurpose[selected][lang]}
      back={{ href: href("/analysis/wallet", lang), label: navItem(graphNav, "check").label[lang] }} />
    {selected === "transaction" ? <Suspense><TransactionContent lang={lang} url={url} publicKey={publicKey} searchParams={searchParams} /></Suspense>
      : selected === "sanctions" ? url && publicKey ? <AddressEntities url={url} publicKey={publicKey} lang={lang} address="" exactOnly />
        : <StorageNotice lang={lang} />
        : <NewAnalysisForm lang={lang} url={url} publicKey={publicKey} />}
  </>;
}

async function WalletContent({ lang, url, publicKey, searchParams }: AnalysisContentProps) {
  const { address } = await searchParams;
  const wallet = typeof address === "string" && address.length <= 100 ? await validateAddress(address) : undefined;
  const initial = wallet?.ok ? wallet.address : undefined;
  return <SmartCheckPage key={initial ?? ""} url={url} publicKey={publicKey} initial={initial}><SmartCheckField lang={lang} /></SmartCheckPage>;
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
