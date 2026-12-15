import Link from "next/link";
import { SavedRiskReports } from "@/components/SavedRiskReports";
import { href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";

export default async function RiskProfilePage({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  const ru = lang === "ru";
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <main className="mx-auto w-full max-w-4xl flex-1 space-y-4 px-5 py-10 sm:px-7">
    <h1 className="text-3xl font-semibold">{ru ? "Личный профиль риска" : "Personal risk profile"}</h1>
    <Link className="inline-block text-sm text-brand underline" href={href("/risk-reports", lang)}>
      {ru ? "Сравнить оценки в сохранённом отчёте" : "Compare scores in a saved report"}
    </Link>
    {url && publicKey ? <SavedRiskReports settings lang={lang} url={url} publicKey={publicKey} />
      : <p>{ru ? "Хранилище аккаунта недоступно." : "Account storage is unavailable."}</p>}
  </main>;
}
