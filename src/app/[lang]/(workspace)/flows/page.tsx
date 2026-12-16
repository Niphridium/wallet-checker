import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice } from "@/components/WorkspacePage";
import { langFrom } from "@/lib/i18n/params";
import { FlowsPage } from "@/programs/relay/flows/FlowsPage";

export default async function Flows({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return url && publicKey ? <FlowsPage lang={lang} url={url} publicKey={publicKey} />
    : <><PageHeader title={lang === "ru" ? "Схемы" : "Schemes"} /><StorageNotice lang={lang} /></>;
}
