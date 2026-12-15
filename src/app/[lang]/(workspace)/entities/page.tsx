import { AddressEntities } from "@/components/AddressEntities";
import { langFrom } from "@/lib/i18n/params";

export const instant = false;

type Props = { params: Promise<{ lang: string }>; searchParams: Promise<{ address?: string | string[] }> };

export default async function EntitiesPage({ params, searchParams }: Props) {
  const lang = await langFrom(params);
  const { address } = await searchParams;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <main className="mx-auto w-full max-w-5xl flex-1 px-5 py-10 sm:px-7">
    <h1 className="mb-5 mt-3 text-3xl font-semibold">{lang === "ru" ? "Каталог меток" : "Entities"}</h1>
    {url && publicKey
      ? <AddressEntities url={url} publicKey={publicKey} lang={lang} address={typeof address === "string" ? address.slice(0, 100) : ""} />
      : <p>{lang === "ru" ? "Хранилище не подключено." : "Storage is not connected."}</p>}
  </main>;
}
