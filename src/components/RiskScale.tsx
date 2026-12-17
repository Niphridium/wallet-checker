import { getDict, type Lang } from "@/lib/i18n";

const TICKS = [0, 35, 70, 100];

type RiskScaleProps = {
  score: number;
  lang: Lang;
  /** Деления 0 / 35 / 70 / 100 под шкалой; без них — в миниатюре PDF. */
  ticks?: boolean;
};

/** Шкала 0–100: три зоны с зазором 2 px (35 / 35 / 30) — серая, жёлтая, красная, отметка на балле и деления. */
export function RiskScale({ score, lang, ticks = true }: RiskScaleProps) {
  const d = getDict(lang);
  return (
    <div role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={score} aria-label={d.report.riskMeter(score)} className="w-full">
      <div className="relative">
        <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-sm">
          <span className="flex-35 bg-line-strong" />
          <span className="flex-35 bg-warn" />
          <span className="flex-30 bg-danger" />
        </div>
        <span aria-hidden className="absolute top-1/2 h-4 w-1.5 -translate-1/2 rounded-sm bg-ink outline-2 outline-surface"
          style={{ left: `${Math.min(100, Math.max(0, score))}%` }} />
      </div>
      {ticks && (
        <div aria-hidden className="type-meta relative mt-2 h-4 text-ink-mute tabular-nums">
          {TICKS.map((tick) => (
            <span key={tick} className={`absolute top-0 ${tick === 0 ? "" : tick === 100 ? "-translate-x-full" : "-translate-x-1/2"}`} style={{ left: `${tick}%` }}>
              {tick}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
