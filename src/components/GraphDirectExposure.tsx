import { useMemo, useState } from "react";
import type { Lang } from "@/lib/i18n";
import type { GraphCategoryObservation, GraphEdge, graphNodeTransfers } from "@/lib/risk/graph";
import { directCounterpartyGroups } from "@/lib/risk/graph-counterparties";
import type { CaseAnnotation } from "@/lib/cases/annotations";
import { GraphExposureChart } from "@/components/GraphExposureChart";

export function GraphDirectExposure({ focus, links, observations, usdAnnotations, lang, open }: {
  focus: string; links: ReturnType<typeof graphNodeTransfers>["links"]; observations?: GraphCategoryObservation[];
  usdAnnotations?: CaseAnnotation[]; lang: Lang; open: (edge: GraphEdge) => void;
}) {
  const ru = lang === "ru";
  const [direction, setDirection] = useState<"in" | "out">(() => links.some(link => link.direction === "in") ? "in" : "out");
  const [expanded, setExpanded] = useState(false);
  const assets = useMemo(() => expanded ? directCounterpartyGroups(links, direction, observations ?? [], usdAnnotations) : [], [expanded, links, direction, observations, usdAnnotations]);
  return <details className="rounded-lg border border-rule px-3 py-2 text-sm" onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">{ru ? "Категории прямых контрагентов" : "Direct counterparty categories"}</summary>
    {expanded && <div className="mt-2 space-y-2">
      <p className="text-xs text-ink-soft">{usdAnnotations ? (ru ? "Доли рассчитаны от суммы переводов с сохранённым курсом в выбранном направлении." : "Shares use the value of transfers with a saved rate in the selected direction.") : ru ? "Доля объёма на видимых связях по меткам из сохранённых проверок." : "Share of the volume on visible links, using labels from saved checks."}</p>
      <div role="group" aria-label={ru ? "Направление переводов" : "Transfer direction"} className="flex flex-wrap gap-1">
        {(["in", "out"] as const).map(value => <button type="button" key={value} aria-pressed={direction === value}
          className="min-h-9 rounded-md border border-rule px-2 text-xs aria-pressed:border-brand aria-pressed:text-brand"
          onClick={() => setDirection(value)}>{value === "in" ? (ru ? "Получено" : "Received") : (ru ? "Отправлено" : "Sent")}</button>)}
      </div>
      {!assets.length && <p role="status" className="text-xs">{ru ? "В этом направлении нет видимых связей." : "No visible connections in this direction."}</p>}
      {assets.map(exposure => <GraphExposureChart focus={focus} direction={direction} key={direction + exposure.asset} exposure={exposure} lang={lang} open={open} />)}
    </div>}
  </details>;
}
