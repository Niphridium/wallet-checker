import { validateAddress } from "@/lib/chains/address";
import { z } from "zod";
import { MonitoredWallets } from "@/components/MonitoredWallets";
import { OwnerOnly } from "@/components/OwnerOnly";
import { WalletRadar } from "@/components/WalletRadar";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice, WorkspaceTabs } from "@/components/WorkspacePage";
import { graphNav } from "@/programs/graph/nav";
import { navItem, navTitle } from "@/shared/nav";
import type { Metadata } from "next";
import { href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";

export const instant = false;

type Props = { params: Promise<{ lang: string }>; searchParams: Promise<{ wallet?: string | string[]; address?: string | string[] }> };

/** Радар: изменения риска по вашим кошелькам, ниже — адреса под ежедневной проверкой. */
export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: navTitle(navItem(graphNav, "radar"), await langFrom(params), "addresses") };
}

export default async function RadarPage({ params, searchParams }: Props) {
  const lang = await langFrom(params);
  const ru = lang === "ru";
  const query = await searchParams;
  const selected = z.uuid().safeParse(query.wallet).data;
  const target = !selected && typeof query.address === "string" && query.address.length <= 100 ? await validateAddress(query.address) : undefined;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <>
    <PageHeader title={ru ? "Радар" : "Radar"} tabs={<WorkspaceTabs lang={lang} item={navItem(graphNav, "radar")} current="addresses" />}
      purpose={ru ? "Раз в сутки проверяем до 5 адресов и сообщаем, когда риск вырос." : "Once a day we check up to 5 addresses and tell you when the risk goes up."}
      action={url && publicKey && <OwnerOnly url={url} publicKey={publicKey}>
        <ButtonLink variant="primary" href={href("/radar", lang) + "#radar-add"}>{ru ? "Добавить адрес" : "Add address"}</ButtonLink>
      </OwnerOnly>} />
    {url && publicKey ? <div className="space-y-10">
      <WalletRadar url={url} publicKey={publicKey} lang={lang} />
      <MonitoredWallets url={url} publicKey={publicKey} lang={lang} selected={selected} focusAddress={target?.ok ? target.address : undefined} />
    </div> : <StorageNotice lang={lang} />}
  </>;
}
