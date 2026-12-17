import type { Metadata } from "next";
import { CasesPage, type CasesRouteProps } from "@/components/CasesPage";
import { langFrom } from "@/lib/i18n/params";
import { GraphDeskFrame } from "../../graph-desk";

/** The words of the button «Новое расследование» that opens this page; a graph imported from a file is a new one too. */
export async function generateMetadata({ params }: Pick<CasesRouteProps, "params">): Promise<Metadata> {
  return { title: (await langFrom(params)) === "ru" ? "Новое расследование" : "New investigation" };
}

export default function NewGraphPage(props: CasesRouteProps) {
  return <GraphDeskFrame><CasesPage {...props} detail newGraph /></GraphDeskFrame>;
}
