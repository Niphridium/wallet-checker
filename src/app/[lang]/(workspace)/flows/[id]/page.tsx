import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice } from "@/components/WorkspacePage";
import { langFrom } from "@/lib/i18n/params";
import { FlowPage } from "@/programs/relay/flows/FlowPage";

type Params = Promise<{ lang: string; id: string }>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The title streams with the page: its params are known only at request time. */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return { title: (await langFrom(params)) === "ru" ? "Схема" : "Scheme" };
}

/** The id is known only at request time, so the page reads it under Suspense (cacheComponents). */
export default function Flow({ params }: { params: Params }) {
  return <Suspense><FlowContent params={params} /></Suspense>;
}

async function FlowContent({ params }: { params: Params }) {
  const lang = await langFrom(params);
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return url && publicKey ? <FlowPage id={id} lang={lang} url={url} publicKey={publicKey} />
    : <><PageHeader title={lang === "ru" ? "Схема" : "Scheme"} /><StorageNotice lang={lang} /></>;
}
