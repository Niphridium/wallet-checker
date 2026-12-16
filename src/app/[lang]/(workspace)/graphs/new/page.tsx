import { CasesPage, type CasesRouteProps } from "@/components/CasesPage";
import { GraphDeskFrame } from "../../graph-desk";

export default function NewGraphPage(props: CasesRouteProps) {
  return <GraphDeskFrame><CasesPage {...props} detail newGraph /></GraphDeskFrame>;
}
