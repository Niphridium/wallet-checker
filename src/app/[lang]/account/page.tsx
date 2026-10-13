import { Account } from "@/components/Account";
import { langFrom } from "@/lib/i18n/params";
export const instant = false;
export default async function AccountPage({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  const url = process.env.SUPABASE_URL; const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-7"><h1 className="mb-8 text-3xl font-semibold">{lang==='ru'?'Мои отчёты и мониторинг':'My reports and monitoring'}</h1>{url&&publicKey?<Account url={url} publicKey={publicKey} lang={lang}/>:<p>{lang==='ru'?'База ещё не подключена.':'Storage is not connected yet.'}</p>}</main>;
}
