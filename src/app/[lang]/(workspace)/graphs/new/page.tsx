import { CasesPage, type CasesRouteProps } from "@/components/CasesPage";

export default function NewGraphPage(props: CasesRouteProps) {
  return <CasesPage {...props} detail newGraph />;
}
