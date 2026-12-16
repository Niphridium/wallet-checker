/** Цвета и шрифты интерфейса. `:root` в globals.css повторяет PALETTE; граф, PDF и OG-картинка берут цвета отсюда. */
export const PALETTE = {
  paper: "#F4F1EA",
  surface: "#FBFAF6",
  surface2: "#EDE8DD",
  ink: "#1F2A24",
  inkSoft: "#4A544D",
  inkMute: "#5B655E",
  rule: "#DDD7CB",
  control: "#7F7868",
  brand: "#2F4A3A",
  brandHover: "#263D30",
  brandInk: "#F4F1EA",
  brandTint: "#E2EADF",
  accent: "#8A5A2B",
  safe: "#3E6B4F",
  safeTint: "#E2EADF",
  safeText: "#2E5440",
  warn: "#B07A1E",
  warnTint: "#F3E6C9",
  warnText: "#7A520E",
  danger: "#A4442E",
  dangerTint: "#F2DCD4",
  dangerText: "#8E3520",
  unknown: "#7C8580",
  unknownTint: "#E9E6DF",
  unknownText: "#4A544D",
} as const;

export const RISK = {
  low: { fill: PALETTE.safe, tint: PALETTE.safeTint, text: PALETTE.safeText },
  medium: { fill: PALETTE.warn, tint: PALETTE.warnTint, text: PALETTE.warnText },
  high: { fill: PALETTE.danger, tint: PALETTE.dangerTint, text: PALETTE.dangerText },
  unknown: { fill: PALETTE.unknown, tint: PALETTE.unknownTint, text: PALETTE.unknownText },
} as const;

export const GRAPH = {
  canvas: PALETTE.surface,
  dot: PALETTE.rule,
  nodeFill: "#C9CEC6",
  nodeBorder: "#6E776F",
  edge: "#6E776F",
  label: PALETTE.ink,
  labelBg: PALETTE.surface,
  selected: PALETTE.brand,
  path: PALETTE.accent,
  entity: "#3F5F7A",
  riskHigh: PALETTE.danger,
  riskMedium: PALETTE.warn,
  riskLow: PALETTE.safe,
} as const;

/** Ряды диаграмм; каждый цвет не меньше 3:1 к surface. */
export const CHART_SERIES = ["#2F4A3A", "#8A5A2B", "#A4442E", "#B07A1E", "#3F5F7A", "#6B4A6E", "#2F6F73", "#6F7A3A", "#7C8580"] as const;

/**
 * Шесть именованных цветов узлов и групп на столе расследования. В документе кейса хранится только ключ;
 * цвет берётся здесь, из рядов диаграмм (не меньше 3:1 к surface). Зелёный бренда, красный риска и серый не взяты.
 */
export const NODE_MARKS = { blue: CHART_SERIES[4], teal: CHART_SERIES[6], olive: CHART_SERIES[7], plum: CHART_SERIES[5], brown: CHART_SERIES[1], amber: CHART_SERIES[3] } as const;
export type NodeMark = keyof typeof NODE_MARKS;
export const NODE_MARK_KEYS = ["blue", "teal", "olive", "plum", "brown", "amber"] as const satisfies readonly NodeMark[];
export const NODE_MARK_NAMES: Record<NodeMark, { ru: string; en: string }> = {
  blue: { ru: "Синий", en: "Blue" }, teal: { ru: "Бирюзовый", en: "Teal" }, olive: { ru: "Оливковый", en: "Olive" },
  plum: { ru: "Сливовый", en: "Plum" }, brown: { ru: "Коричневый", en: "Brown" }, amber: { ru: "Янтарный", en: "Amber" },
};

/** Цвета пометок на графе. Они сохранены в графах пользователей: значения не менять. */
export const GRAPH_ANNOTATION_COLORS = ["#70b7ff", "#ad94ff", "#f685ba", "#fd9e66", "#f3d777", "#86db84", "#62d6c2", "#e5eaf2"] as const;

export const FONT = { sans: "Inter", display: "Cormorant Garamond", mono: "JetBrains Mono" } as const;
