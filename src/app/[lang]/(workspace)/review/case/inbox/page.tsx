import { CaseReviewInbox } from "@/components/CaseReviewInbox";
import { reviewInboxSearch } from "@/lib/cases/review-inbox";
import { langFrom } from "@/lib/i18n/params";

export const instant = false;

export default async function CaseReviewInboxPage({ params, searchParams }: {
  params: Promise<{ lang: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [lang, query] = await Promise.all([langFrom(params), searchParams]);
  const ru = lang === "ru";
  const filter = reviewInboxSearch.safeParse(query).data ?? reviewInboxSearch.parse({});
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <main className="mx-auto w-full max-w-5xl flex-1 space-y-4 px-4 py-7 sm:px-7">
    <h1 className="text-3xl font-semibold">{ru ? "Входящие рецензии" : "Review inbox"}</h1>
    {url && key ? <CaseReviewInbox filter={filter} lang={lang} url={url} publicKey={key} />
      : <p>{ru ? "Хранилище рецензий не подключено." : "Review storage is not connected."}</p>}
  </main>;
}
