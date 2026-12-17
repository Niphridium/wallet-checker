import type { ReactNode } from "react";
import { Check, TriangleAlert, X } from "lucide-react";
import { getDict, type Lang } from "@/lib/i18n";
import type { Tone } from "@/lib/ui/palette";

/** Метка: высота 24 px, подпись 12 px, радиус 4. Состояние читается по форме и слову, не только по цвету. */
const PILL = "type-pill inline-flex h-6 max-w-full shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm";

/** Тон → цвет метки по правилу трёх цветов (docs/UI-RULES.ru.md). */
const TONE: Record<Tone, string> = {
  neutral: "bg-neutral-tint text-neutral-text",
  progress: "bg-progress-tint text-progress",
  attention: "bg-warn-tint text-warn-text",
  done: "bg-ok-bg text-ok",
  negative: "bg-danger-tint text-danger-text",
  critical: "bg-danger text-on-danger",
};

/** Знак формы, чтобы тон читался не только цветом: ◐ в работе, ⚠ внимание, ✓ выполнено, ✕ отрицательный итог, ! срочно. */
const MARK: Record<Tone, ReactNode> = {
  neutral: null,
  progress: <span aria-hidden className="flex size-2.5 shrink-0 overflow-hidden rounded-full border-[1.5px] border-current"><span className="w-1/2 bg-current" /></span>,
  attention: <TriangleAlert aria-hidden />,
  done: <Check aria-hidden strokeWidth={2.5} />,
  negative: <X aria-hidden strokeWidth={2.5} />,
  critical: <span aria-hidden className="font-semibold">!</span>,
};

/** Знак серой метки «Новая»: пустой кружок. */
export const NEW_MARK = <span aria-hidden className="size-2.5 shrink-0 rounded-full border-[1.5px] border-current" />;

/**
 * Метка статуса или полезной информации. Знак формы ставится по тону сам; `icon` его заменяет (значок источника,
 * стрелка «Рост»), `icon={null}` убирает.
 */
export function Badge({ tone = "neutral", icon, children }: { tone?: Tone; icon?: ReactNode; children: ReactNode }) {
  const mark = icon === undefined ? MARK[tone] : icon;
  return <span className={`${PILL} ${mark ? "pr-2 pl-1.5" : "px-2"} ${TONE[tone]} [&>svg]:size-3.5 [&>svg]:shrink-0`}>{mark}{children}</span>;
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
/** Уровень риска — три цвета важности: низкий серый, средний жёлтый, высокий красная заливка; без оценки серый. */
const LEVEL: Record<Level, { bars: 0 | 1 | 2 | 3; tone: string }> = {
  low: { bars: 1, tone: TONE.neutral },
  medium: { bars: 2, tone: TONE.attention },
  high: { bars: 3, tone: TONE.critical },
  unknown: { bars: 0, tone: TONE.neutral },
};
/** Цвет уровня для своих меток (балл на «Сегодня»): тот же, что у RiskBadge. */
export const levelTone = (level: Level) => LEVEL[level].tone;

/** Единственный способ показать уровень риска: деления и слово («Низкий риск», «Средний риск», «Высокий риск»). */
export function RiskBadge({ level, lang, size = "md" }: { level: Level; lang: Lang; size?: "md" | "sm" }) {
  const d = getDict(lang);
  const { bars, tone } = LEVEL[level];
  const box = size === "md" ? "h-7 gap-2 pr-3 pl-2.5 text-sm font-medium" : `${PILL} pr-2 pl-1.5`;
  return (
    <span className={`inline-flex max-w-full shrink-0 items-center whitespace-nowrap rounded-sm ${box} ${tone}`}>
      <Meter bars={bars} size={size} />
      {level === "unknown" ? d.report.tabVerdict.insufficient : d.level[level]}
    </span>
  );
}

/** Уровень и балл в строке списка: баллы стоят в один столбик. */
export function RiskScore({ level, score, lang }: { level: Level; score: number; lang: Lang }) {
  return <span className="inline-flex items-center gap-2"><RiskBadge level={level} lang={lang} size="sm" />
    <span className="min-w-6.5 text-right font-medium tabular-nums">{score}</span></span>;
}

/**
 * Тяжесть фактора: «Высокий / Средний / Низкий» с теми же делениями; «Наблюдение» (info) — пунктирная рамка и пустой кружок,
 * балл не меняет.
 */
export function SeverityBadge({ severity, lang }: { severity: "high" | "medium" | "low" | "info"; lang: Lang }) {
  const d = getDict(lang);
  if (severity === "info") return (
    <span className={`${PILL} border border-dashed border-control pr-2 pl-1.5 text-neutral-text`}>
      <span aria-hidden className="size-2.25 shrink-0 rounded-full border-[1.5px] border-current" />
      {d.severity.info}
    </span>
  );
  const { bars, tone } = LEVEL[severity];
  return <span className={`${PILL} pr-2 pl-1.5 ${tone}`}><Meter bars={bars} />{d.severity[severity]}</span>;
}
