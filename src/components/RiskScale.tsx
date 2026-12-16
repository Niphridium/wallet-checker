import { getDict, type Lang } from "@/lib/i18n";

const TICKS = [0, 35, 70, 100];

/** Шкала 0–100: зоны 0–34, 35–69, 70–100, деления 0/35/70/100 и засечка на балле. */
export function RiskScale({ score, lang }: { score: number; lang: Lang }) {
  const d = getDict(lang);
  return (
    <div role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={score} aria-label={d.report.riskMeter(score)} className="w-full">
      <div className="relative h-5">
        <div className="absolute inset-x-0 top-1.5 flex h-2 overflow-hidden rounded-full">
          <span className="w-[35%] bg-safe" />
          <span className="w-[35%] bg-warn" />
          <span className="w-[30%] bg-danger" />
        </div>
        <span aria-hidden className="absolute top-0 h-5 w-1 -translate-x-1/2 rounded-full bg-ink ring-2 ring-surface" style={{ left: `${score}%` }} />
      </div>
      <div aria-hidden className="relative mt-1 h-5 text-xs text-ink-mute tabular-nums">
        {TICKS.map((tick) => (
          <span key={tick} className={`absolute top-0 flex flex-col ${tick === 0 ? "items-start" : tick === 100 ? "-translate-x-full items-end" : "-translate-x-1/2 items-center"}`} style={{ left: `${tick}%` }}>
            <span className="h-1 w-px bg-ink-mute" />
            {tick}
          </span>
        ))}
      </div>
    </div>
  );
}
