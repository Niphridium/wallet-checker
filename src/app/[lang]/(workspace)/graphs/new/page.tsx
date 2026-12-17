import type { Metadata } from "next";
import { CasesPage, type CasesRouteProps } from "@/components/CasesPage";
import { langFrom } from "@/lib/i18n/params";
import { GraphDeskFrame } from "../../graph-desk";

/** The words of the button «Новый граф» that opens this page; a graph imported from a file is a new graph too. */
export async function generateMetadata({ params }: Pick<CasesRouteProps, "params">): Promise<Metadata> {
  return { title: (await langFrom(params)) === "ru" ? "Новый граф" : "New graph" };
}

export default function NewGraphPage(props: CasesRouteProps) {
  return <GraphDeskFrame><CasesPage {...props} detail newGraph /></GraphDeskFrame>;
}
