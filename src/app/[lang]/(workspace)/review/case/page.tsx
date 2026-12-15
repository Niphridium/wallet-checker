import Link from "next/link";
import { z } from "zod";
import { AssignedCaseReview } from "@/components/AssignedCaseReview";
import { reviewReturnLocation } from "@/lib/cases/review-inbox";
import { href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";

export const instant = false;

export default async function CaseReviewPage({ params, searchParams }: {
  params: Promise<{ lang: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [lang, query] = await Promise.all([langFrom(params), searchParams]);
  const ru = lang === "ru";
  const id = z.uuid().safeParse(query.id).data;
  const origin = reviewReturnLocation(query);
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <main className="mx-auto w-full max-w-4xl flex-1 space-y-4 px-4 py-7 sm:px-7">
    <Link className="inline-block text-sm text-brand underline" href={href(origin.path, lang)}>
      {origin.from === "graphs" ? (ru ? "К моим графам" : "Back to my graphs")
        : origin.from === "assigned" ? (ru ? "К графам на моей рецензии" : "Back to assigned graphs")
        : (ru ? "К входящим рецензиям" : "Back to review inbox")}
    </Link>
    <h1 className="text-3xl font-semibold">{ru ? "Материалы для рецензирования" : "Case review materials"}</h1>
    {id && url && key ? <AssignedCaseReview origin={origin.params} id={id} lang={lang} url={url} publicKey={key} />
      : <p>{ru ? "Ссылка на рецензирование недоступна." : "The review link is unavailable."}</p>}
  </main>;
}
