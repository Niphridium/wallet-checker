import { WorkspaceShell } from "@/components/WorkspaceShell";
import { langFrom } from "@/lib/i18n/params";
import type { ReactNode } from "react";

export default async function WorkspaceLayout({ children, params }: { children: ReactNode; params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  return <WorkspaceShell lang={lang} url={process.env.SUPABASE_URL} publicKey={process.env.SUPABASE_PUBLISHABLE_KEY}>{children}</WorkspaceShell>;
}
