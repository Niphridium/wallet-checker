import type { Metadata } from "next";
import { CasesPage, type CasesRouteProps } from "@/components/CasesPage";
import { langFrom } from "@/lib/i18n/params";
import { GraphDeskFrame } from "../../graph-desk";

/** The case title is the owner's and is read after sign-in, so the tab names only the kind of page, like the header before it loads. */
export async function generateMetadata({ params }: Pick<CasesRouteProps, "params">): Promise<Metadata> {
  return { title: (await langFrom(params)) === "ru" ? "Кейс" : "Case" };
}

export default function CasePage(props: CasesRouteProps) {
  return <GraphDeskFrame><CasesPage {...props} detail /></GraphDeskFrame>;
}
