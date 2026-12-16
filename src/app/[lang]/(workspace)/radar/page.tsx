import { validateAddress } from "@/lib/chains/address";
import { z } from "zod";
import { OwnerOnly } from "@/components/OwnerOnly";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice, WorkspaceTabs } from "@/components/WorkspacePage";
import { graphNav } from "@/programs/graph/nav";
import { RadarAddresses } from "@/programs/graph/radar/RadarAddresses";
import { RadarCard } from "@/programs/graph/radar/RadarCard";
import { TASK_STATES } from "@/core/tasks/model";
import { SignedTaskList } from "@/core/tasks/TaskList";
import { navItem, navTitle } from "@/shared/nav";
import type { Metadata } from "next";
import { href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";

export const instant = false;

type Query = { wallet?: string | string[]; address?: string | string[]; view?: string | string[]; state?: string | string[]; day?: string | string[] };
type Props = { params: Promise<{ lang: string }>; searchParams: Promise<Query> };

/**
 * Радар (wave R2): the addresses with their rise over 24 hours, 7 and 30 days and the bars of rises by day (`?day=`);
 * `?wallet=` the address card, «почему вырос» first; `?view=signals` the tab «Сигналы».
 */
export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  return { title: navTitle(navItem(graphNav, "radar"), await langFrom(params), (await searchParams).view === "signals" ? "signals" : "addresses") };
}

export default async function RadarPage({ params, searchParams }: Props) {
  const lang = await langFrom(params);
  const ru = lang === "ru";
  const query = await searchParams;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (query.view === "signals") {
    // The same list of tasks as «Входящие», with the filter «радар» (05-app.md, «Поправки», 3; simplification У2).
    const state = TASK_STATES.find(value => value === query.state) ?? "open";
    return <>
      <PageHeader title={ru ? "Радар" : "Radar"} tabs={<WorkspaceTabs lang={lang} item={navItem(graphNav, "radar")} current="signals" />}
        purpose={ru ? "Сигналы радара: по одной задаче на кошелёк. Задача открывается во «Входящих»." : "Radar signals: one task per wallet. A task opens in the inbox."} />
      {url && publicKey ? <SignedTaskList lang={lang} url={url} publicKey={publicKey} view="radar" state={state} /> : <StorageNotice lang={lang} />}
    </>;
  }
  const selected = z.uuid().safeParse(query.wallet).data;
  if (selected) return url && publicKey ? <RadarCard url={url} publicKey={publicKey} lang={lang} id={selected} />
    : <><PageHeader title={ru ? "Радар" : "Radar"} back={{ href: href("/radar", lang), label: ru ? "Радар" : "Radar" }} /><StorageNotice lang={lang} /></>;
  const day = typeof query.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(query.day) ? query.day : undefined;
  const target = typeof query.address === "string" && query.address.length <= 100 ? await validateAddress(query.address) : undefined;
  return <>
    <PageHeader title={ru ? "Радар" : "Radar"} tabs={<WorkspaceTabs lang={lang} item={navItem(graphNav, "radar")} current="addresses" />}
      purpose={ru ? "Раз в сутки проверяем до 5 адресов и сообщаем, когда риск вырос." : "Once a day we check up to 5 addresses and tell you when the risk goes up."}
      action={url && publicKey && <OwnerOnly url={url} publicKey={publicKey}>
        <ButtonLink variant="primary" href={href("/radar", lang) + "#radar-add"}>{ru ? "Добавить адрес" : "Add address"}</ButtonLink>
      </OwnerOnly>} />
    {url && publicKey ? <RadarAddresses url={url} publicKey={publicKey} lang={lang} day={day} focusAddress={target?.ok ? target.address : undefined} />
      : <StorageNotice lang={lang} />}
  </>;
}
