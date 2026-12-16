import { CasesPage, type CasesRouteProps } from "@/components/CasesPage";

export default function GraphsPage(props: CasesRouteProps) {
  return <CasesPage {...props} graphLibrary />;
}
