import { validateAddress } from "@/lib/chains/address";
import { redirect } from "next/navigation";
import { z } from "zod";
import { OwnerOnly } from "@/components/OwnerOnly";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice } from "@/components/WorkspacePage";
import { graphNav } from "@/programs/graph/nav";
import { RADAR_FILTERS } from "@/programs/graph/radar/model";
import { RadarAddresses } from "@/programs/graph/radar/RadarAddresses";
import { TASK_STATES } from "@/core/tasks/model";
import { navItem, navTitle } from "@/shared/nav";
import type { Metadata } from "next";
import { href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";

export const instant = false;

type Query = {
  wallet?: string | string[]; address?: string | string[]; filter?: string | string[]; day?: string | string[];
  view?: string | string[]; state?: string | string[];
};
type Props = { params: Promise<{ lang: string }>; searchParams: Promise<Query> };

/**
 * Радар (раскладка 17.12): плитки-фильтры (`?filter=`), адреса с ростом за 24 часа, 7 и 30 дней, столбцы роста по дням (`?day=`)
 * и инспектор адреса справа (`?wallet=`). Сигналы радара живут во «Входящих»: старая вкладка `?view=signals` ведёт туда.
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: navTitle(navItem(graphNav, "radar"), await langFrom(params)) };
}

export default async function RadarPage({ params, searchParams }: Props) {
  const lang = await langFrom(params);
  const ru = lang === "ru";
  const query = await searchParams;
  if (query.view === "signals") {
    const state = TASK_STATES.find(value => value === query.state && value !== "open");
    redirect(href(`/inbox?${new URLSearchParams({ source: "radar", ...state && { state } })}`, lang));
  }
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const view = {
    filter: RADAR_FILTERS.find(value => value === query.filter),
    day: typeof query.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(query.day) ? query.day : undefined,
    wallet: z.uuid().safeParse(query.wallet).data,
  };
  const target = typeof query.address === "string" && query.address.length <= 100 ? await validateAddress(query.address) : undefined;
  return <>
    <PageHeader title={ru ? "Радар" : "Radar"}
      purpose={ru ? "Раз в сутки проверяем адреса и присылаем сигнал во «Входящие», когда риск вырос." : "Once a day we check the addresses and send a signal to the inbox when the risk rises."}
      action={url && publicKey && <OwnerOnly url={url} publicKey={publicKey}>
        <ButtonLink variant="primary" href={href("/radar", lang) + "#radar-add"}>{ru ? "Добавить адрес" : "Add address"}</ButtonLink>
      </OwnerOnly>} />
    {url && publicKey ? <RadarAddresses url={url} publicKey={publicKey} lang={lang} view={view} focusAddress={target?.ok ? target.address : undefined} />
      : <StorageNotice lang={lang} />}
  </>;
}
