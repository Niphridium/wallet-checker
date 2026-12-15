import Link from "next/link";
import { notFound } from "next/navigation";
import { DemoReviewWorkflow } from "@/components/DemoReviewWorkflow";
import { href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { reviewKinds } from "@/lib/onboarding/demo-review";

export function generateStaticParams() {
  return reviewKinds.map(kind => ({ kind }));
}

export default async function ReviewWorkflowPage({ params }: { params: Promise<{ lang: string; kind: string }> }) {
  const [{ kind: path }, lang] = await Promise.all([params, langFrom(params)]);
  const kind = reviewKinds.find(option => option === path);
  if (!kind) notFound();
  const ru = lang === "ru";
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <main className="mx-auto w-full max-w-4xl flex-1 space-y-4 px-4 py-7 sm:px-7">
    <Link className="text-sm text-brand underline" href={href(`/review/${kind}`, lang)}>
      {ru ? "К очереди заявок" : "Back to application queue"}
    </Link>
    <h1 className="text-3xl font-semibold">{ru ? "Этапы проверки" : "Review steps"} · {kind.toUpperCase()}</h1>
    {url && key ? <DemoReviewWorkflow kind={kind} url={url} publicKey={key} lang={lang} />
      : <p>{ru ? "Хранилище маршрутов не подключено." : "Workflow storage is not connected."}</p>}
  </main>;
}
