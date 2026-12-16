import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice } from "@/components/WorkspacePage";
import { langFrom } from "@/lib/i18n/params";
import { z } from "@/lib/zod";
import { marketNav } from "@/programs/market/nav";
import { Market } from "@/programs/market/uploads/Market";
import { navItem, navTitle } from "@/shared/nav";

export const instant = false;

type Props = { params: Promise<{ lang: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: navTitle(navItem(marketNav, "uploads"), await langFrom(params)) };
}

/** A situation line of a file: line 1 is the header, so 2 to 46. */
const line = z.string().regex(/^(?:[2-9]|[1-3][0-9]|4[0-6])$/).transform(Number);

/** «Рынок» → «Загрузки»: `?batch=` one upload, `?batch=&item=` one of its lines; anything else is ignored. */
export default async function MarketPage({ params, searchParams }: Props) {
  const lang = await langFrom(params);
  const query = await searchParams;
  const batch = z.uuid().safeParse(query.batch).data;
  const item = batch ? line.safeParse(query.item).data : undefined;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return url && publicKey ? <Market lang={lang} url={url} publicKey={publicKey} batch={batch} item={item} />
    : <><PageHeader title={lang === "ru" ? "Загрузки" : "Uploads"} /><StorageNotice lang={lang} /></>;
}
