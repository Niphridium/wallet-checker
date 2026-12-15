import { CasesPage } from "@/components/CasesPage";
import type { ComponentProps } from "react";

export default function NewGraphPage(props: ComponentProps<typeof CasesPage>) {
  return <CasesPage {...props} detail newGraph />;
}
