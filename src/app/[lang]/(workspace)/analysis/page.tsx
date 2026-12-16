import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { graphNav } from "@/programs/graph/nav";
import { navItem, navTitle } from "@/shared/nav";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: navTitle(navItem(graphNav, "check"), await langFrom(params)) };
}

export default async function AnalysisPage({ params }: { params: Promise<{ lang: string }> }) {
  redirect(href("/analysis/wallet", await langFrom(params)));
}
