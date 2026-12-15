import { CasesPage } from "@/components/CasesPage";

export default function CasePage(props: Parameters<typeof CasesPage>[0]) {
  return <CasesPage {...props} detail />;
}
