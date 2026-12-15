import { Suspense } from "react";
import { AssistantWorkspace } from "@/components/AssistantWorkspace";
import { langFrom } from "@/lib/i18n/params";

export default async function AssistantPage({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  const ru = lang === "ru";
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <main className="mx-auto w-full max-w-5xl flex-1 space-y-5 px-4 py-7 sm:px-7">
    <h1 className="text-3xl font-semibold">{ru ? "Помощник расследований" : "Investigation assistant"}</h1>
    {url && publicKey ? <Suspense><AssistantWorkspace lang={lang} url={url} publicKey={publicKey} /></Suspense>
      : <p>{ru ? "Хранилище кейсов недоступно." : "Case storage is unavailable."}</p>}
  </main>;
}
