import type { ReactNode } from "react";
import { getDict, type Lang } from "@/lib/i18n";

/** Пилюля: высота 26 px, жирная подпись 11.5 px. Состояние читается по форме и слову, не только по цвету. */
const PILL = "type-pill inline-flex h-6.5 max-w-full shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full";

const TONE = {
  neutral: "bg-surface-2 text-unknown-text",
  safe: "bg-safe-tint text-safe-text",
  warn: "bg-warn-tint text-warn-text",
  danger: "bg-danger-tint text-danger-text",
  unknown: "bg-unknown-tint text-unknown-text",
  brand: "bg-brand-tint text-accent",
  ink: "bg-ink text-surface",
  sun: "bg-t-sun text-ink",
  rose: "bg-t-rose text-ink",
  lilac: "bg-t-lilac text-ink",
  blue: "bg-t-blue text-ink",
  mint: "bg-t-mint text-ink",
} as const;

type BadgeTone = keyof typeof TONE;

/** Простая пилюля: серая по умолчанию; пастельные тона — для источника (Радар, Рынок, Задача) со значком 14 px. */
export function Badge({ tone = "neutral", icon, children }: { tone?: BadgeTone; icon?: ReactNode; children: ReactNode }) {
  return <span className={`${PILL} ${icon ? "pr-2.5 pl-2" : "px-2.5"} ${TONE[tone]} [&>svg]:size-3.5 [&>svg]:shrink-0`}>{icon}{children}</span>;
}

/** Три деления: 1, 2 или 3 закрашены для низкого, среднего и высокого; 0 — нет оценки. */
function Meter({ bars, size = "sm" }: { bars: 0 | 1 | 2 | 3; size?: "md" | "sm" }) {
  const heights = size === "md" ? ["h-1.5", "h-2.25", "h-3.25"] : ["h-1.25", "h-2", "h-2.75"];
  return (
    <span aria-hidden className={`flex shrink-0 items-end gap-0.5 ${size === "md" ? "h-3.25" : "h-2.75"}`}>
      {heights.map((height, index) => <span key={height} className={`w-0.75 rounded-[1px] bg-current ${height}${index < bars ? "" : " opacity-30"}`} />)}
    </span>
  );
}

type Level = "low" | "medium" | "high" | "unknown";
const LEVEL: Record<Level, { bars: 0 | 1 | 2 | 3; tone: string }> = {
  low: { bars: 1, tone: "bg-safe-tint text-ink" },
  medium: { bars: 2, tone: "bg-warn-tint text-warn-text" },
  high: { bars: 3, tone: "bg-danger text-surface" },
  unknown: { bars: 0, tone: "bg-unknown-tint text-unknown-text" },
};

/** Единственный способ показать уровень риска: деления и слово («Низкий риск», «Средний риск», «Высокий риск»). */
export function RiskBadge({ level, lang, size = "md" }: { level: Level; lang: Lang; size?: "md" | "sm" }) {
  const d = getDict(lang);
  const { bars, tone } = LEVEL[level];
  const box = size === "md" ? "h-8 gap-2 pr-3.5 pl-3 text-sm font-bold" : `${PILL} pr-2.5 pl-2`;
  return (
    <span className={`inline-flex max-w-full shrink-0 items-center whitespace-nowrap rounded-full ${box} ${tone}`}>
      <Meter bars={bars} size={size} />
      {level === "unknown" ? d.report.tabVerdict.insufficient : d.level[level]}
    </span>
  );
}

/**
 * Тяжесть фактора: «Высокий / Средний / Низкий» с теми же делениями; «Наблюдение» (info) — пунктирная рамка и пустой кружок,
 * балл не меняет.
 */
export function SeverityBadge({ severity, lang }: { severity: "high" | "medium" | "low" | "info"; lang: Lang }) {
  const d = getDict(lang);
  if (severity === "info") return (
    <span className={`${PILL} border border-dashed border-control bg-surface pr-2.5 pl-2 text-unknown-text`}>
      <span aria-hidden className="size-2.25 shrink-0 rounded-full border-[1.5px] border-current" />
      {d.severity.info}
    </span>
  );
  const { bars, tone } = LEVEL[severity];
  return <span className={`${PILL} pr-2.5 pl-2 ${tone}`}><Meter bars={bars} />{d.severity[severity]}</span>;
}

const STATUS = {
  /** Новый: чёрная обводка и точка. */
  new: { tone: "bg-surface text-ink shadow-[inset_0_0_0_1.5px_var(--ink)]", mark: <span aria-hidden className="size-2 shrink-0 rounded-full bg-current" /> },
  /** В работе: фиолетовая пилюля с наполовину закрашенным кружком. */
  work: { tone: "bg-pick-bg text-pick", mark: <span aria-hidden className="flex size-2.5 shrink-0 overflow-hidden rounded-full border-[1.5px] border-current"><span className="w-1/2 bg-current" /></span> },
  /** Закрыт: серая пилюля с галочкой. */
  closed: { tone: "bg-surface-2 text-unknown-text", mark: <Check /> },
  /** Готово / проверено: зелёная пилюля с галочкой. */
  ok: { tone: "bg-ok-bg text-ok", mark: <Check /> },
} as const;

function Check() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

/** Статус кейса или задачи; подпись даёт вызывающий («Новый», «В работе», «Закрыт»…). */
export function StatusBadge({ status, children }: { status: keyof typeof STATUS; children: ReactNode }) {
  return <span className={`${PILL} pr-2.5 pl-2 ${STATUS[status].tone}`}>{STATUS[status].mark}{children}</span>;
}
