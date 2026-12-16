import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { langFrom } from "@/lib/i18n/params";
import type { ReactNode } from "react";

/** Публичная часть: шапка, содержимое, подвал. У отчёта своя раскладка с тем же видом и шагом кода: (report)/layout.tsx. */
export default async function SiteLayout({ children, params }: { children: ReactNode; params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  return <>
    <SiteHeader lang={lang} url={process.env.SUPABASE_URL} publicKey={process.env.SUPABASE_PUBLISHABLE_KEY} />
    <main id="main" className="flex flex-1 flex-col">{children}</main>
    <SiteFooter lang={lang} />
  </>;
}
