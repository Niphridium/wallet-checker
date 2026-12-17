/**
 * Цвета и шрифты интерфейса: дизайн владельца «Chain Intelligence», две темы с одними именами.
 * CONSOLE — тёмная: рабочее место, публичный сайт, картинка для ссылок. REPORT — светлая: всё, что уходит наружу, —
 * страница отчёта, PDF, досье кейса и файлы графа. globals.css повторяет обе темы; граф, PDF и картинка берут цвета отсюда.
 * brand — заливка главной кнопки (на тёмном светлая, на бумаге синяя), никогда не цвет текста. signal — жёлтый знак системы:
 * выбранный узел, путь денег, одно слово заголовка; focus — кольцо фокуса; plate — выбранный сегмент на дорожке.
 * Цвета статусов — по правилу трёх цветов (docs/UI-RULES.ru.md): серый neutral*, светло-оранжевый progress*, жёлтый warn*,
 * зелёный ok*, красный danger*.
 */
export type Palette = Readonly<Record<
  "paper" | "surface" | "surface2" | "ink" | "inkSoft" | "inkMute" | "rule" | "lineStrong" | "control"
  | "plate" | "brand" | "brandHover" | "brandInk" | "link" | "focus" | "signal" | "onSignal" | "navy" | "onNavy"
  | "neutral" | "neutralTint" | "neutralText" | "progress" | "progressTint" | "warn" | "warnTint" | "warnText"
  | "ok" | "okBg" | "danger" | "onDanger" | "dangerTint" | "dangerText" | "scrim", string>>;

export const CONSOLE: Palette = {
  paper: "#141519",
  surface: "#1B1C22",
  surface2: "#25272E",
  ink: "#F2F2F4",
  inkSoft: "#B4B6BF",
  inkMute: "#8F929C",
  rule: "#2C2E36",
  lineStrong: "#4A4D58",
  control: "#6F727D",
  plate: "#3A3D47",
  brand: "#F2F2F4",
  brandHover: "#D5D6DC",
  brandInk: "#141519",
  link: "#8FB4FF",
  focus: "#FDEA02",
  signal: "#FDEA02",
  onSignal: "#141519",
  navy: "#1D2A4A",
  onNavy: "#FFFFFF",
  neutral: "#9AA0AB",
  neutralTint: "#25272E",
  neutralText: "#9AA0AB",
  progress: "#FF9A52",
  progressTint: "#3A2416",
  warn: "#F2C94C",
  warnTint: "#352D12",
  warnText: "#F2C94C",
  ok: "#4FD49B",
  okBg: "#15302A",
  danger: "#D7263D",
  onDanger: "#FFFFFF",
  dangerTint: "#3A1A20",
  dangerText: "#FF5C6C",
  scrim: "#08090B",
};

export const REPORT: Palette = {
  paper: "#F7F5F0",
  surface: "#FFFFFF",
  surface2: "#EFEDE7",
  ink: "#15161A",
  inkSoft: "#44464F",
  inkMute: "#63656E",
  rule: "#DCD8CF",
  lineStrong: "#B9B5AB",
  control: "#85827A",
  plate: "#FFFFFF",
  brand: "#2F3FB3",
  brandHover: "#26349A",
  brandInk: "#FFFFFF",
  link: "#2F3FB3",
  focus: "#2F3FB3",
  signal: "#FDEA02",
  onSignal: "#141519",
  navy: "#1D2A4A",
  onNavy: "#FFFFFF",
  neutral: "#5F636C",
  neutralTint: "#EBEBE8",
  neutralText: "#5F636C",
  progress: "#A9480B",
  progressTint: "#FCEBDC",
  warn: "#B07E00",
  warnTint: "#F8F0CC",
  warnText: "#7C6200",
  ok: "#1C7547",
  okBg: "#DFF3E8",
  danger: "#B3122A",
  onDanger: "#FFFFFF",
  dangerTint: "#FBE4E7",
  dangerText: "#B3122A",
  scrim: "#15161A",
};

/** Тема документа или холста. */
export type Theme = "console" | "report";
export const THEME: Readonly<Record<Theme, Palette>> = { console: CONSOLE, report: REPORT };

/**
 * Тоны правила трёх цветов (docs/UI-RULES.ru.md). Важность: neutral — полезная информация, attention — обратить внимание,
 * critical — критично и срочно (красная заливка). Этапы работы: neutral — новое и промежуточное, progress — в работе,
 * done — выполнено, negative — отменено, отклонено, ошибка (красный без заливки).
 */
export type Tone = "neutral" | "progress" | "attention" | "done" | "negative" | "critical";

/** Уровень риска — те же три цвета: низкий серый, средний жёлтый, высокий красный; без оценки — серый. */
const risk = (p: Palette) => ({
  low: { fill: p.neutral, tint: p.neutralTint, text: p.neutralText },
  medium: { fill: p.warn, tint: p.warnTint, text: p.warnText },
  high: { fill: p.danger, tint: p.dangerTint, text: p.dangerText },
  unknown: { fill: p.neutral, tint: p.neutralTint, text: p.neutralText },
}) as const;
/** Уровни риска для документов (светлая тема). */
export const RISK = risk(REPORT);

/**
 * Граф: кошелёк — серый круг, сервис — синий скруглённый квадрат, санкции и заморозка — красная заливка (critical), лицо
 * или организация — пустая рамка. Заливка узлов светлая в обеих темах, поэтому значки на них тёмные, на красном — светлые.
 * Риск — обводка: средний жёлтый, высокий красный. Выбранный узел и путь денег на столе жёлтые (signal), на бумаге синие.
 */
export type GraphColors = Readonly<Record<
  "canvas" | "dot" | "nodeFill" | "nodeBorder" | "service" | "serviceBorder" | "edge" | "outflow" | "label" | "labelSoft" | "labelBg"
  | "selected" | "path" | "entity" | "root" | "critical" | "riskHigh" | "riskMedium" | "peerLink" | "note" | "noteBorder", string>>;
const graph = (p: Palette, own: Pick<GraphColors, "nodeFill" | "nodeBorder" | "service" | "serviceBorder" | "edge" | "outflow" | "selected" | "path" | "peerLink">): GraphColors => ({
  canvas: p.surface, dot: p.rule, label: p.ink, labelSoft: p.inkSoft, labelBg: p.surface, entity: p.inkSoft, root: p.ink,
  critical: p.danger, riskHigh: p.dangerText, riskMedium: p.warn, note: p.warnTint, noteBorder: p.warn, ...own,
});
export const GRAPH: Readonly<Record<Theme, GraphColors>> = {
  console: graph(CONSOLE, { nodeFill: "#C9CCD4", nodeBorder: "#8F929C", service: "#6EA8FF", serviceBorder: "#6EA8FF", edge: "#747783", outflow: "#B4B6BF",
    selected: CONSOLE.signal, path: CONSOLE.signal, peerLink: "#8FB4FF" }),
  report: graph(REPORT, { nodeFill: "#D6D8DD", nodeBorder: "#7C808A", service: "#A9C6FF", serviceBorder: "#2F5FD0", edge: "#85827A", outflow: "#44464F",
    selected: REPORT.brand, path: REPORT.brand, peerLink: "#2F5FD0" }),
};
/** Значок на узле и плашка сети: одни и те же в обеих темах. */
export const NODE_GLYPH = { ink: CONSOLE.paper, paper: CONSOLE.ink } as const;

/**
 * Диаграмма «Категории прямых контрагентов», не меньше 3:1 к surface своей темы. Красные — санкции и заморозка, синий —
 * сервис, как на графе; у адресов с несколькими метками свои цвета.
 */
export const CHART = {
  console: { labeled: "#2DD4BF", unknown: CONSOLE.neutral, ofac: CONSOLE.dangerText, frozen: "#FFB3BB", service: GRAPH.console.service,
    "frozen+ofac": "#C39BFF", "ofac+service": CONSOLE.warn, "frozen+service": "#A3C45A", "frozen+ofac+service": "#D9A066" },
  report: { labeled: "#0F766E", unknown: REPORT.neutral, ofac: REPORT.danger, frozen: "#E0566B", service: GRAPH.report.serviceBorder,
    "frozen+ofac": "#7C3FC9", "ofac+service": REPORT.warn, "frozen+service": "#5B7A1A", "frozen+ofac+service": "#8A5A2B" },
} as const satisfies Record<Theme, Record<string, string>>;

/** Узлы рисунка «Merey Trace» на главной и картинке для ссылок. */
export const TRACE = { blue: "#6EA8FF", teal: "#2FD6C0", violet: "#B58CFF" } as const;

/**
 * Шесть именованных цветов узлов и групп на столе расследования. В документе кейса хранится только ключ, цвет берётся
 * здесь — свой для стола и для документов (не меньше 3:1 к surface). Жёлтый знака, цвета риска и серый не взяты.
 */
export const NODE_MARK_KEYS = ["blue", "teal", "olive", "plum", "brown", "amber"] as const;
export type NodeMark = (typeof NODE_MARK_KEYS)[number];
export const NODE_MARKS: Readonly<Record<Theme, Readonly<Record<NodeMark, string>>>> = {
  console: { blue: "#7C8CFF", teal: "#2DD4BF", olive: "#A3C45A", plum: "#E08BD8", brown: "#D9A066", amber: "#E5A800" },
  report: { blue: "#3346A8", teal: "#0F766E", olive: "#5B7A1A", plum: "#8E3B8F", brown: "#8A5A2B", amber: "#A47E00" },
};
export const NODE_MARK_NAMES: Record<NodeMark, { ru: string; en: string }> = {
  blue: { ru: "Синий", en: "Blue" }, teal: { ru: "Бирюзовый", en: "Teal" }, olive: { ru: "Оливковый", en: "Olive" },
  plum: { ru: "Сливовый", en: "Plum" }, brown: { ru: "Коричневый", en: "Brown" }, amber: { ru: "Янтарный", en: "Amber" },
};

/** Цвета пометок на графе. Они сохранены в графах пользователей: значения не менять. */
export const GRAPH_ANNOTATION_COLORS = ["#70b7ff", "#ad94ff", "#f685ba", "#fd9e66", "#f3d777", "#86db84", "#62d6c2", "#e5eaf2"] as const;

/**
 * Шрифты файлов: они лежат в assets/fonts и регистрируются в PDF и картинке для ссылок под этими именами. Сайт рисует
 * те же четыре через next/font; sans здесь — ещё и запасное имя для холста графа.
 */
export const FONT = { sans: "Inter", serif: "Spectral", display: "Unbounded", mono: "JetBrains Mono" } as const;
