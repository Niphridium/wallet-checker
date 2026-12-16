import type { Lang } from "@/lib/i18n";

/** Иконка пункта: имя, по которому WorkspaceShell берёт значок lucide-react. У каждого пункта своя. */
export type WorkspaceIcon = "check" | "investigations" | "radar" | "reports" | "lists" | "cases" | "assistant";

type Label = Record<Lang, string>;
/** Вкладка страницы: путь без языка. */
export type WorkspaceTab = { id: string; label: Label; href: string };

export type WorkspaceItem = {
  id: string;
  label: Label;
  /** Путь без языка. */
  href: string;
  icon: WorkspaceIcon;
  /** Вкладки `Tabs` в заголовке страницы пункта. */
  tabs?: readonly WorkspaceTab[];
  /** Другие пути пункта. Пункт подсвечивают его путь, вкладки, эти пути и всё под ними; выигрывает самое длинное совпадение. */
  match?: readonly string[];
};

export type WorkspaceProgram = { id: string; label: Label; items: readonly WorkspaceItem[] };

/**
 * Рабочее место: программы и их пункты (спецификация 5.2). Программа видна, только когда в ней есть готовый раздел:
 * «Рынок» добавится одной записью вместе со своими страницами.
 */
export const WORKSPACE_NAV: readonly WorkspaceProgram[] = [
  {
    id: "graph", label: { ru: "Граф", en: "Graph" }, items: [
      { id: "check", label: { ru: "Проверить", en: "Check" }, href: "/analysis/wallet", icon: "check", match: ["/analysis"], tabs: [
        { id: "wallet", label: { ru: "Кошелёк", en: "Wallet" }, href: "/analysis/wallet" },
        { id: "transaction", label: { ru: "Транзакция", en: "Transaction" }, href: "/analysis/transaction" },
        { id: "batch", label: { ru: "Несколько адресов", en: "Several addresses" }, href: "/analysis/batch" },
        { id: "trace", label: { ru: "Связь адресов", en: "Address link" }, href: "/analysis/trace" },
        { id: "sanctions", label: { ru: "Санкции и метки", en: "Sanctions and labels" }, href: "/analysis/sanctions" },
      ] },
      { id: "investigations", label: { ru: "Расследования", en: "Investigations" }, href: "/graphs", icon: "investigations" },
      { id: "radar", label: { ru: "Радар", en: "Radar" }, href: "/radar", icon: "radar", match: ["/monitoring"], tabs: [
        { id: "addresses", label: { ru: "Адреса", en: "Addresses" }, href: "/radar" },
        { id: "signals", label: { ru: "Сигналы", en: "Signals" }, href: "/monitoring/alerts" },
      ] },
      { id: "reports", label: { ru: "Отчёты", en: "Reports" }, href: "/risk-reports", icon: "reports", tabs: [
        { id: "saved", label: { ru: "Сохранённые", en: "Saved" }, href: "/risk-reports" },
        { id: "history", label: { ru: "История", en: "History" }, href: "/analysis/history" },
        { id: "mentions", label: { ru: "Где встречался адрес", en: "Where an address appears" }, href: "/address-history" },
        { id: "fund-sources", label: { ru: "Источники средств", en: "Sources of funds" }, href: "/analysis/fund-sources" },
        { id: "fund-destinations", label: { ru: "Куда ушли", en: "Destinations" }, href: "/analysis/fund-destinations" },
        { id: "coinjoin", label: { ru: "CoinJoin", en: "CoinJoin" }, href: "/analysis/coinjoin" },
      ] },
      { id: "lists", label: { ru: "Списки и метки", en: "Lists and labels" }, href: "/lists", icon: "lists", tabs: [
        { id: "lists", label: { ru: "Мои списки", en: "My lists" }, href: "/lists" },
        { id: "labels", label: { ru: "Метки адресов", en: "Address labels" }, href: "/entities" },
      ] },
    ],
  },
  {
    id: "relay", label: { ru: "Relay", en: "Relay" }, items: [
      { id: "cases", label: { ru: "Кейсы", en: "Cases" }, href: "/cases", icon: "cases" },
      { id: "assistant", label: { ru: "Помощник", en: "Assistant" }, href: "/assistant", icon: "assistant" },
    ],
  },
];

/** «Сегодня» — первая страница после входа; ссылка у имени в верхней полосе. */
export const WORKSPACE_HOME = { href: "/account", label: { ru: "Сегодня", en: "Today" } } as const;

export type WorkspaceLocation = {
  program?: WorkspaceProgram;
  item?: WorkspaceItem;
};

/**
 * Где мы: программа и пункт по адресу страницы (`/ru/radar` → Граф · Радар). Язык в начале пути необязателен.
 * Кейс, открытый из списка графов (`from=graphs`), остаётся в «Расследованиях».
 */
export function workspaceLocation(pathname: string, from?: string | null): WorkspaceLocation {
  const path = ("/" + pathname.split(/[?#]/, 1)[0].replace(/^\/(?:ru|en)(?=\/|$)/, "").replace(/^\/+|\/+$/g, "")).replace(/\/{2,}/g, "/");
  let best: (WorkspaceLocation & { length: number }) | undefined;
  for (const program of WORKSPACE_NAV) {
    for (const item of program.items) {
      for (const prefix of [item.href, ...(item.tabs ?? []).map(tab => tab.href), ...(item.match ?? [])]) {
        if ((path === prefix || path.startsWith(prefix + "/")) && prefix.length > (best?.length ?? 0)) best = { program, item, length: prefix.length };
      }
    }
  }
  if (best?.item?.id === "cases" && path !== "/cases" && from === "graphs") return itemLocation("investigations");
  return best ? { program: best.program, item: best.item } : {};
}

function itemLocation(id: string): WorkspaceLocation {
  for (const program of WORKSPACE_NAV) {
    const item = program.items.find(entry => entry.id === id);
    if (item) return { program, item };
  }
  return {};
}

/** Пункт меню по его id: заголовок страницы и её вкладки. */
export function workspaceItem(id: string): WorkspaceItem {
  const { item } = itemLocation(id);
  if (!item) throw new Error("Unknown workspace item: " + id);
  return item;
}
