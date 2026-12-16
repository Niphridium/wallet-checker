import type { Metadata } from "next";
import { Suspense } from "react";
import { AssistantWorkspace } from "@/components/AssistantWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice } from "@/components/WorkspacePage";
import { langFrom } from "@/lib/i18n/params";
import { relayNav } from "@/programs/relay/nav";
import { navItem, navTitle } from "@/shared/nav";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: navTitle(navItem(relayNav, "assistant"), await langFrom(params)) };
}

export default async function AssistantPage({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  const ru = lang === "ru";
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <>
    <PageHeader title={ru ? "Помощник" : "Assistant"}
      purpose={ru ? "Ответы только по данным выбранного кейса: адреса, переводы и доказательства." : "Answers drawn only from the chosen case: addresses, transfers and evidence."} />
    {url && publicKey ? <Suspense><AssistantWorkspace lang={lang} url={url} publicKey={publicKey} /></Suspense>
      : <StorageNotice lang={lang} />}
  </>;
}
