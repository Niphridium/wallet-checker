import { WalletRadar } from "@/components/WalletRadar";
import { langFrom } from "@/lib/i18n/params";
import { href } from "@/lib/i18n";

export default async function RadarPage({params}: {params: Promise<{lang:string}>}) {
  const lang = await langFrom(params);
  const ru = lang === "ru";
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <main className="mx-auto w-full max-w-6xl space-y-5 px-5 py-8">
    <a className="text-sm text-brand underline" href={href("/monitoring",lang)}>{ru ? "Отслеживаемые кошельки" : "Monitored wallets"}</a>
    <h1 className="text-3xl font-semibold">{ru ? "Радар кошельков" : "Wallet radar"}</h1>
    {url && publicKey ? <WalletRadar url={url} publicKey={publicKey} lang={lang}/> : <p>{ru ? "Хранилище недоступно." : "Storage is unavailable."}</p>}
  </main>;
}
