import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice } from "@/components/WorkspacePage";
import { langFrom } from "@/lib/i18n/params";
import { FlowPage } from "@/programs/relay/flows/FlowPage";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export default async function Flow({ params }: { params: Promise<{ lang: string; id: string }> }) {
  const lang = await langFrom(params);
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return url && publicKey ? <FlowPage id={id} lang={lang} url={url} publicKey={publicKey} />
    : <><PageHeader title={lang === "ru" ? "Схема" : "Scheme"} /><StorageNotice lang={lang} /></>;
}
