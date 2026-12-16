import { CasesPage, type CasesRouteProps } from "@/components/CasesPage";
import { GraphDeskFrame } from "../../graph-desk";

export default function CasePage(props: CasesRouteProps) {
  return <GraphDeskFrame><CasesPage {...props} detail /></GraphDeskFrame>;
}
