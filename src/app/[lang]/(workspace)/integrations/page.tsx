import { ReportApiKeys } from "@/components/ReportApiKeys";
import { langFrom } from "@/lib/i18n/params";

export const instant = false;

export default async function IntegrationsPage({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  const ru = lang === "ru";
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <main className="mx-auto w-full max-w-6xl flex-1 space-y-4 px-4 py-7 sm:px-7">
    <h1 className="text-3xl font-semibold">{ru ? "Интеграции" : "Integrations"}</h1>
    {url && publicKey ? <ReportApiKeys lang={lang} url={url} publicKey={publicKey} />
      : <p>{ru ? "Хранилище ключей не подключено." : "Key storage is not connected."}</p>}
  </main>;
}
