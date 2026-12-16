import type { Metadata } from "next";
import { CasesPage, type CasesRouteProps } from "@/components/CasesPage";
import { langFrom } from "@/lib/i18n/params";
import { graphNav } from "@/programs/graph/nav";
import { navItem, navTitle } from "@/shared/nav";

export async function generateMetadata({ params }: Pick<CasesRouteProps, "params">): Promise<Metadata> {
  return { title: navTitle(navItem(graphNav, "investigations"), await langFrom(params)) };
}

export default function GraphsPage(props: CasesRouteProps) {
  return <CasesPage {...props} graphLibrary />;
}
