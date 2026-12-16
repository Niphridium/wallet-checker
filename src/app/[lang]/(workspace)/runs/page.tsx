import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice } from "@/components/WorkspacePage";
import { langFrom } from "@/lib/i18n/params";
import { RunsPage } from "@/programs/relay/runs/RunsPage";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export default async function Runs({ params, searchParams }: {
  params: Promise<{ lang: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const lang = await langFrom(params);
  const report = (await searchParams).report;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return url && publicKey ? <RunsPage lang={lang} url={url} publicKey={publicKey} report={typeof report === "string" && UUID.test(report) ? report : undefined} />
    : <><PageHeader title={lang === "ru" ? "Запуски" : "Runs"} /><StorageNotice lang={lang} /></>;
}
