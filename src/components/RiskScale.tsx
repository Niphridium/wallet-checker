import { getDict, type Lang } from "@/lib/i18n";

const TICKS = [0, 35, 70, 100];

type RiskScaleProps = {
  score: number;
  lang: Lang;
  /** На карточке с цветным фоном (средний и высокий риск) первая зона белая: серая на цветном фоне теряется. */
  onTint?: boolean;
  /** Деления 0 / 35 / 70 / 100 под шкалой; без них — в миниатюре PDF. */
  ticks?: boolean;
};

/** Шкала 0–100 «Стеклянного пульта»: три зоны с зазором 3 px (35 / 35 / 30), круглая отметка на балле и деления. */
export function RiskScale({ score, lang, onTint, ticks = true }: RiskScaleProps) {
  const d = getDict(lang);
  return (
    <div role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={score} aria-label={d.report.riskMeter(score)} className="w-full">
      <div className="relative">
        <div className="flex h-2 gap-0.75">
          <span className={`flex-35 rounded-full ${onTint ? "bg-surface" : "bg-neutral-tint"}`} />
          <span className="flex-35 rounded-full bg-warn-tint" />
          <span className="flex-30 rounded-full bg-danger" />
        </div>
        <span aria-hidden className="absolute top-1/2 size-4.5 -translate-1/2 rounded-full border-3 border-surface bg-ink shadow-plate"
          style={{ left: `${Math.min(100, Math.max(0, score))}%` }} />
      </div>
      {ticks && (
        <div aria-hidden className="type-meta relative mt-2 h-4 text-ink-soft tabular-nums">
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
