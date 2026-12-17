/**
 * Цвета и шрифты интерфейса (дизайн «Стеклянный пульт»). `:root` в globals.css повторяет PALETTE; граф, PDF и OG-картинка берут цвета отсюда.
 * brand — оранжевая заливка (главная кнопка, включённый переключатель, кольцо выбранного узла), никогда не цвет текста;
 * оранжевый текст и кольцо фокуса — accent. Цвета статусов — по правилу трёх цветов (docs/UI-RULES.ru.md):
 * серый neutral*, светло-оранжевый progressTint, жёлтый warn*, зелёный ok*, красный danger*.
 */
export const PALETTE = {
  paper: "#ECEEF2",
  surface: "#FFFFFF",
  surface2: "#E6E9EE",
  ink: "#14161B",
  inkSoft: "#5F6573",
  inkMute: "#5A606D",
  rule: "#E3E5EA",
  lineStrong: "#CDD1D8",
  control: "#7D8390",
  brand: "#FF7A3D",
  brandHover: "#F26A2B",
  brandInk: "#1A120D",
  accent: "#B34210",
  neutral: "#767C89",
  neutralTint: "#E6E9EE",
  neutralText: "#565C68",
  progressTint: "#FFE6D6",
  warn: "#B26A00",
  warnTint: "#FBE8AF",
  warnText: "#8A5300",
  ok: "#18703F",
  okBg: "#DCF2E3",
  danger: "#B42318",
  dangerTint: "#FBDFDA",
  dangerText: "#B42318",
  nav: "#121418",
  onNav: "#F3F4F6",
  navMuted: "#9BA1AE",
  navChip: "#2A2C30",
} as const;

/**
 * Тоны правила трёх цветов (docs/UI-RULES.ru.md). Важность: neutral — полезная информация, attention — обратить внимание,
 * critical — критично и срочно (красная заливка). Этапы работы: neutral — новое и промежуточное, progress — в работе,
 * done — выполнено, negative — отменено, отклонено, ошибка (светло-красный).
 */
export type Tone = "neutral" | "progress" | "attention" | "done" | "negative" | "critical";

/** Уровень риска — те же три цвета: низкий серый, средний жёлтый, высокий красный; без оценки — серый. */
export const RISK = {
  low: { fill: PALETTE.neutral, tint: PALETTE.neutralTint, text: PALETTE.neutralText },
  medium: { fill: PALETTE.warn, tint: PALETTE.warnTint, text: PALETTE.warnText },
  high: { fill: PALETTE.danger, tint: PALETTE.dangerTint, text: PALETTE.dangerText },
  unknown: { fill: PALETTE.neutral, tint: PALETTE.neutralTint, text: PALETTE.neutralText },
} as const;

/** Граф: серые узлы и связи, исходящий перевод — цветом текста, выбранный узел — оранжевым кольцом, риск — тремя цветами. */
export const GRAPH = {
  canvas: PALETTE.surface,
  dot: PALETTE.rule,
  nodeFill: "#D5D9E0",
  nodeBorder: "#7C818C",
  edge: "#7C818C",
  outflow: PALETTE.ink,
  label: PALETTE.ink,
  labelBg: PALETTE.surface,
  selected: PALETTE.brand,
  path: PALETTE.accent,
  entity: "#3D4350",
  riskHigh: PALETTE.danger,
  riskMedium: PALETTE.warn,
  riskLow: PALETTE.neutral,
  /** Связь двух сравниваемых адресов. Это не статус, поэтому синий: у статусов синего нет. */
  peerLink: "#2F6BCF",
} as const;

/** Ряды диаграмм; каждый цвет не меньше 3:1 к surface. Красный в рядах — только санкции (OFAC). */
export const CHART_SERIES = ["#3D4350", "#8A5A2B", PALETTE.danger, PALETTE.warn, "#3346A8", "#8E3B8F", "#0F766E", "#5B7A1A", PALETTE.neutral] as const;

/**
 * Шесть именованных цветов узлов и групп на столе расследования. В документе кейса хранится только ключ;
 * цвет берётся здесь (не меньше 3:1 к surface). Оранжевый бренда, цвета риска и серый не взяты.
 */
export const NODE_MARKS = { blue: CHART_SERIES[4], teal: CHART_SERIES[6], olive: CHART_SERIES[7], plum: CHART_SERIES[5], brown: CHART_SERIES[1], amber: "#A47E00" } as const;
export type NodeMark = keyof typeof NODE_MARKS;
export const NODE_MARK_KEYS = ["blue", "teal", "olive", "plum", "brown", "amber"] as const satisfies readonly NodeMark[];
export const NODE_MARK_NAMES: Record<NodeMark, { ru: string; en: string }> = {
  blue: { ru: "Синий", en: "Blue" }, teal: { ru: "Бирюзовый", en: "Teal" }, olive: { ru: "Оливковый", en: "Olive" },
  plum: { ru: "Сливовый", en: "Plum" }, brown: { ru: "Коричневый", en: "Brown" }, amber: { ru: "Янтарный", en: "Amber" },
};

/** Цвета пометок на графе. Они сохранены в графах пользователей: значения не менять. */
export const GRAPH_ANNOTATION_COLORS = ["#70b7ff", "#ad94ff", "#f685ba", "#fd9e66", "#f3d777", "#86db84", "#62d6c2", "#e5eaf2"] as const;

/**
 * Шрифты PDF и OG-картинки: файлы в assets/fonts регистрируются под этими именами. Сайт рисует Manrope и JetBrains Mono
 * через next/font (переменные --font-sans и --font-mono); sans здесь — ещё и запасное имя для холста графа.
 */
export const FONT = { sans: "Inter", display: "Cormorant Garamond", mono: "JetBrains Mono" } as const;
