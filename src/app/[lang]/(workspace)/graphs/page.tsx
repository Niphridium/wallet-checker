import { CasesPage } from "@/components/CasesPage";
import type { ComponentProps } from "react";

export default function GraphsPage(props: ComponentProps<typeof CasesPage>) {
  return <CasesPage {...props} graphLibrary />;
}
