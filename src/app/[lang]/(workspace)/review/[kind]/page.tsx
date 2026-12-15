import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DemoReviewQueue } from "@/components/DemoReviewQueue";
import { langFrom } from "@/lib/i18n/params";
import { href, type Lang } from "@/lib/i18n";
import { findDemoApplication, reviewKinds, type ReviewKind } from "@/lib/onboarding/demo-review";

type SearchParams = Promise<{ application?: string | string[] }>;

export function generateStaticParams() {
  return reviewKinds.map(kind => ({ kind }));
}

export default async function ReviewPage({ params, searchParams }: { params: Promise<{ lang: string; kind: string }>; searchParams: SearchParams }) {
  const [{ kind: path }, lang] = await Promise.all([params, langFrom(params)]);
  const kind = reviewKinds.find(option => option === path);
  if (!kind) notFound();
  const ru = lang === "ru";
  const title = kind === "kyc" ? (ru ? "Проверка физлиц (KYC)" : "Individual review (KYC)")
    : (ru ? "Проверка компаний (KYB)" : "Company review (KYB)");
  return <main className="mx-auto w-full max-w-6xl flex-1 space-y-5 px-4 py-7 sm:px-7">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-3xl font-semibold">{title}</h1>
        <p className="mt-2 text-sm text-ink-soft">{ru ? "Учебные заявки с синтетическими сведениями." : "Practice applications with synthetic evidence."}</p>
      </div>
      <Link href={href(`/review/${kind}/workflow`, lang)} className="rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand">
        {ru ? "Настроить этапы" : "Configure steps"}
      </Link>
    </div>
    <Suspense><ReviewContent kind={kind} lang={lang} searchParams={searchParams} /></Suspense>
  </main>;
}

async function ReviewContent({ kind, lang, searchParams }: { kind: ReviewKind; lang: Lang; searchParams: SearchParams }) {
  const { application } = await searchParams;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  return url && key ? <DemoReviewQueue kind={kind} selected={findDemoApplication(application, kind)?.id} lang={lang} url={url} publicKey={key} />
    : <p>{lang === "ru" ? "Хранилище решений не подключено." : "Decision storage is not connected."}</p>;
}
