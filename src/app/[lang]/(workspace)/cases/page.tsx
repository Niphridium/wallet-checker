import type { Metadata } from "next";
import { CasesPage, type CasesRouteProps } from "@/components/CasesPage";
import { langFrom } from "@/lib/i18n/params";
import { relayNav } from "@/programs/relay/nav";
import { navItem, navTitle } from "@/shared/nav";

export async function generateMetadata({ params }: Pick<CasesRouteProps, "params">): Promise<Metadata> {
  return { title: navTitle(navItem(relayNav, "cases"), await langFrom(params)) };
}

export default function CaseListPage(props: CasesRouteProps) {
  return <CasesPage {...props} />;
}
