import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { langFrom } from "@/lib/i18n/params";
import type { ReactNode } from "react";

export default async function SiteLayout({ children, params }: { children: ReactNode; params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  return <>
    <SiteHeader lang={lang} />
    <div className="h-20" aria-hidden />
    {children}
    <SiteFooter lang={lang} />
  </>;
}
