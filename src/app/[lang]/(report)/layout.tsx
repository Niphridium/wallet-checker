import { SecondFactorGate } from "@/components/SecondFactor";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { langFrom } from "@/lib/i18n/params";
import type { ReactNode } from "react";

/**
 * The report opens for guests too: the public header and footer, without the workspace menu. The owner's actions on it
 * call signed-in routes, so a session without a recent app code sees the code step first, as in the workspace (C-05).
 * Without a session the gate renders the report unchanged.
 */
export default async function ReportLayout({ children, params }: { children: ReactNode; params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  const url = process.env.SUPABASE_URL, publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <>
    <SiteHeader lang={lang} url={url} publicKey={publicKey} />
    <main id="main" className="flex flex-1 flex-col">
      <SecondFactorGate url={url} publicKey={publicKey} lang={lang}>{children}</SecondFactorGate>
    </main>
    <SiteFooter lang={lang} />
  </>;
}
