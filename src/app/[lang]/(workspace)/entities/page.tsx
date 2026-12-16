import { AddressEntities } from "@/components/AddressEntities";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice, WorkspaceTabs } from "@/components/WorkspacePage";
import { graphNav } from "@/programs/graph/nav";
import { navItem } from "@/shared/nav";
import { langFrom } from "@/lib/i18n/params";

export const instant = false;

type Props = { params: Promise<{ lang: string }>; searchParams: Promise<{ address?: string | string[] }> };

export default async function EntitiesPage({ params, searchParams }: Props) {
  const lang = await langFrom(params);
  const { address } = await searchParams;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <>
    <PageHeader title={lang === "ru" ? "Списки и метки" : "Lists and labels"} tabs={<WorkspaceTabs lang={lang} item={navItem(graphNav, "lists")} current="labels" />}
      purpose={lang === "ru" ? "Метки сервисов для адреса и ваша проверка этих меток." : "Service labels for an address and your review of them."} />
    {url && publicKey
      ? <AddressEntities url={url} publicKey={publicKey} lang={lang} address={typeof address === "string" ? address.slice(0, 100) : ""} />
      : <StorageNotice lang={lang} />}
  </>;
}
