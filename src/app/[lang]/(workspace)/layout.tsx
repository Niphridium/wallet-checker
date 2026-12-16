import { SecondFactorGate } from "@/components/SecondFactor";
import { WorkspaceAlerts } from "@/components/WorkspaceAlerts";
import { WorkspaceShell } from "@/components/WorkspaceShell";
import { langFrom } from "@/lib/i18n/params";
import type { ReactNode } from "react";

export default async function WorkspaceLayout({ children, params }: { children: ReactNode; params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  const url = process.env.SUPABASE_URL, publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const alerts = url && publicKey ? <WorkspaceAlerts url={url} publicKey={publicKey} lang={lang} /> : null;
  return <WorkspaceShell lang={lang} alerts={alerts}>
    <SecondFactorGate url={url} publicKey={publicKey} lang={lang}>{children}</SecondFactorGate>
  </WorkspaceShell>;
}
