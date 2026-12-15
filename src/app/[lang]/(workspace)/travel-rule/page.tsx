import { TravelRuleDemo } from "@/components/TravelRuleDemo";
import { langFrom } from "@/lib/i18n/params";
import { demoTransferIds } from "@/lib/travel-rule/demo";

export const instant = false;

type Props = { params: Promise<{ lang: string }>; searchParams: Promise<{ transfer?: string | string[] }> };

export default async function TravelRulePage({ params, searchParams }: Props) {
  const lang = await langFrom(params);
  const { transfer } = await searchParams;
  const initialTransfer = demoTransferIds.find(id => id === transfer);
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <main className="mx-auto w-full max-w-5xl flex-1 px-5 py-10 sm:px-7">
    <h1 className="mb-3 mt-3 text-3xl font-semibold">Travel Rule</h1>
    <p className="mb-6 text-sm text-ink-soft">{lang === "ru"
      ? "Демо на синтетических данных. Ответы и время сценария управляются с экрана."
      : "Synthetic demo. You control the replies and the scenario clock here."}</p>
    {url && publicKey
      ? <TravelRuleDemo url={url} publicKey={publicKey} lang={lang} initialTransfer={initialTransfer} />
      : <p>{lang === "ru" ? "Хранилище кейсов не подключено." : "Case storage is not connected."}</p>}
  </main>;
}
