import { z } from "zod";
import { CaseHandoffPreview } from "@/components/CaseHandoffPreview";
import { langFrom } from "@/lib/i18n/params";

export const instant = false;

export default async function CaseHandoffPage({ params, searchParams }: {
  params: Promise<{ lang: string }>; searchParams: Promise<{ id?: string | string[] }>;
}) {
  const [lang, query] = await Promise.all([langFrom(params), searchParams]);
  const ru = lang === "ru";
  const id = z.uuid().safeParse(query.id).data;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <main className="mx-auto w-full max-w-4xl flex-1 space-y-4 px-4 py-7 sm:px-7">
    <h1 className="text-3xl font-semibold">{ru ? "Черновик внутренней передачи" : "Internal handoff draft"}</h1>
    {id && url && key ? <CaseHandoffPreview id={id} lang={lang} url={url} publicKey={key} />
      : <p>{ru ? "Ссылка на черновик недоступна." : "The draft link is unavailable."}</p>}
  </main>;
}
