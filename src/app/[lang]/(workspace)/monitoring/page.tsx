import { validateAddress } from "@/lib/chains/address";
import { z } from "zod";
import { MonitoredWallets } from "@/components/MonitoredWallets";
import { href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";

export const instant = false;

type Props = { params: Promise<{ lang: string }>; searchParams: Promise<{ wallet?: string | string[]; address?: string | string[] }> };

export default async function MonitoringPage({ params, searchParams }: Props) {
  const lang = await langFrom(params);
  const query = await searchParams;
  const selected = z.uuid().safeParse(query.wallet).data;
  const target = !selected && typeof query.address === "string" && query.address.length <= 100 ? await validateAddress(query.address) : undefined;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-7">
    <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-3xl font-semibold">{lang === "ru" ? "Отслеживаемые кошельки" : "Monitored wallets"}</h1>
      <nav className="flex gap-4 text-sm">
        <a className="text-brand underline" href={href("/monitoring/radar", lang)}>{lang === "ru" ? "Радар кошельков" : "Wallet radar"}</a>
        <a className="text-brand underline" href={href("/monitoring/alerts", lang)}>{lang === "ru" ? "Алерты" : "Alerts"}</a>
      </nav>
    </div>
    {url && publicKey ? <MonitoredWallets url={url} publicKey={publicKey} lang={lang} selected={selected} focusAddress={target?.ok ? target.address : undefined} />
      : <p>{lang === "ru" ? "База ещё не подключена." : "Storage is not connected yet."}</p>}
  </main>;
}
