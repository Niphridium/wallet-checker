import { getDict, type Lang } from "@/lib/i18n";
import type { RiskLevel } from "@/lib/risk/types";

const LEVEL_COLOR: Record<RiskLevel, string> = {
  low: "var(--safe)",
  medium: "var(--warn)",
  high: "var(--danger)",
};

/**
 * Шкала 0–100 с тремя зонами (0–34, 35–69, 70–100) и засечкой на скоре.
 * Деления каждые 10 пунктов — как на линейке.
 */
export function RiskScale({ score, level, lang }: { score: number; level: RiskLevel; lang: Lang }) {
  const d = getDict(lang);
  return (
    <div className="w-full">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-sm font-medium" style={{ color: LEVEL_COLOR[level] }}>
          {d.level[level]}
        </span>
        <span className="text-sm text-ink-soft">
          <span className="text-2xl font-semibold text-ink tabular-nums">{score}</span> {d.report.outOf}
        </span>
      </div>
      <div
        className="relative mt-3 h-10"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={score}
        aria-label={d.report.riskMeter(score)}
      >
        <div className="absolute inset-x-0 top-3 flex h-2 overflow-hidden rounded-full">
          <div className="h-full bg-safe/70" style={{ width: "35%" }} />
          <div className="h-full bg-warn/70" style={{ width: "35%" }} />
          <div className="h-full bg-danger/70" style={{ width: "30%" }} />
        </div>
        {Array.from({ length: 11 }, (_, i) => (
          <span
            key={i}
            className="absolute top-6 w-px bg-rule"
            style={{ left: `${i * 10}%`, height: i % 5 === 0 ? 10 : 6 }}
            aria-hidden
          />
        ))}
        <span
          className="scale-marker absolute top-0 -ml-[7px] block h-8 w-[14px]"
          style={{ left: `${score}%` }}
          aria-hidden
        >
          <span className="absolute left-1/2 top-0 h-8 w-[3px] -translate-x-1/2 rounded-full bg-ink" />
          <span className="absolute left-1/2 top-[9px] size-3.5 -translate-x-1/2 rounded-full border-[3px] border-ink bg-paper" />
        </span>
      </div>
      <div className="relative h-4 text-[11px] text-ink-soft tabular-nums" aria-hidden>
        {[0, 35, 70, 100].map((v) => (
          <span
            key={v}
            className="absolute"
            style={{ left: `${v}%`, transform: v === 0 ? "none" : v === 100 ? "translateX(-100%)" : "translateX(-50%)" }}
          >
            {v}
          </span>
        ))}
      </div>
    </div>
  );
}

export { LEVEL_COLOR };
