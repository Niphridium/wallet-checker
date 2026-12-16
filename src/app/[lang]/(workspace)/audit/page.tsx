import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice } from "@/components/WorkspacePage";
import { langFrom } from "@/lib/i18n/params";
import { AuditJournal } from "@/programs/relay/audit/AuditJournal";

export default async function AuditPage({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return url && publicKey ? <AuditJournal lang={lang} url={url} publicKey={publicKey} />
    : <><PageHeader title={lang === "ru" ? "Журнал" : "Journal"} /><StorageNotice lang={lang} /></>;
}
