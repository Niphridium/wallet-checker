import { redirect } from "next/navigation";
import { href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";

export default async function AnalysisPage({ params }: { params: Promise<{ lang: string }> }) {
  redirect(href("/analysis/wallet", await langFrom(params)));
}
