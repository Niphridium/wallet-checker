import { validateAddress } from "@/lib/chains/address";
import { z } from "zod";
import { MonitoredWallets } from "@/components/MonitoredWallets";
import { WalletRadar } from "@/components/WalletRadar";
import { href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";

export const instant = false;

type Props = { params: Promise<{ lang: string }>; searchParams: Promise<{ wallet?: string | string[]; address?: string | string[] }> };

/** Радар кошельков: отдельный раздел вместо мониторинга. Сверху — карта и изменения риска, ниже — управление адресами. */
export default async function RadarPage({ params, searchParams }: Props) {
  const lang = await langFrom(params);
  const ru = lang === "ru";
  const query = await searchParams;
  const selected = z.uuid().safeParse(query.wallet).data;
  const target = !selected && typeof query.address === "string" && query.address.length <= 100 ? await validateAddress(query.address) : undefined;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publicKey) return <main className="mx-auto w-full max-w-6xl px-5 py-8"><p>{ru ? "Хранилище недоступно." : "Storage is unavailable."}</p></main>;
  return <main className="mx-auto w-full max-w-6xl space-y-8 px-5 py-8 sm:px-7">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-3xl font-semibold">{ru ? "Радар кошельков" : "Wallet radar"}</h1>
      <a className="text-sm text-brand underline" href={href("/monitoring/alerts", lang)}>{ru ? "Алерты" : "Alerts"}</a>
    </div>
    <WalletRadar url={url} publicKey={publicKey} lang={lang} />
    <section id="radar-wallets" className="scroll-mt-20 space-y-4 border-t border-rule pt-8">
      <h2 className="text-xl font-semibold">{ru ? "Адреса в радаре" : "Addresses on the radar"}</h2>
      <MonitoredWallets url={url} publicKey={publicKey} lang={lang} selected={selected} focusAddress={target?.ok ? target.address : undefined} />
    </section>
  </main>;
}
