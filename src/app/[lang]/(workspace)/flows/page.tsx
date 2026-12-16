import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice, WorkspaceTabs } from "@/components/WorkspacePage";
import { langFrom } from "@/lib/i18n/params";
import { FlowsPage } from "@/programs/relay/flows/FlowsPage";
import { relayNav } from "@/programs/relay/nav";
import { navItem, navTitle } from "@/shared/nav";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: navTitle(navItem(relayNav, "flows"), await langFrom(params), "flows") };
}

export default async function Flows({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const item = navItem(relayNav, "flows");
  return url && publicKey ? <FlowsPage lang={lang} url={url} publicKey={publicKey} />
    : <><PageHeader title={item.label[lang]} tabs={<WorkspaceTabs lang={lang} item={item} current="flows" />} /><StorageNotice lang={lang} /></>;
}
