import type { Lang } from "@/lib/i18n";

/** Текст пункта на двух языках. */
export type NavLabel = Readonly<Record<Lang, string>>;

/** Вкладка страницы пункта. `href` — путь без языка. */
export type NavTab = { readonly id: string; readonly label: NavLabel; readonly href: string };

/**
 * Пункт меню программы. Его подсвечивают свой путь, пути вкладок, пути из `match` и всё под ними; выигрывает самое длинное
 * совпадение. `icon` — имя значка, который рисует рамка рабочего места; у каждого пункта своё.
 */
export type NavItem = {
  readonly id: string;
  readonly label: NavLabel;
  /** Путь без языка. */
  readonly href: string;
  readonly icon: string;
  /** Вкладки `Tabs` в заголовке страницы пункта. */
  readonly tabs?: readonly NavTab[];
  /** Другие пути пункта, без своей ссылки в меню. */
  readonly match?: readonly string[];
};

/** Меню одной программы — её файл `src/programs/<p>/nav.ts` (05-app.md §б). Первый пункт открывает программу. */
export type ProgramNav = { readonly id: string; readonly label: NavLabel; readonly items: readonly NavItem[] };

/** Заголовок вкладки браузера для страницы пункта: «Пункт», а на любой вкладке, кроме первой, — «Пункт · Вкладка». */
export function navTitle(item: NavItem, lang: Lang, tab?: string): string {
  const tabs = item.tabs ?? [];
  const index = tab === undefined ? -1 : tabs.findIndex(entry => entry.id === tab);
  return index > 0 ? `${item.label[lang]} · ${tabs[index].label[lang]}` : item.label[lang];
}

/** Пункт программы по id: заголовок и вкладки его страниц. Неизвестный id — ошибка в коде, а не в данных. */
export function navItem<P extends ProgramNav>(program: P, id: P["items"][number]["id"]): P["items"][number] {
  const item = program.items.find(entry => entry.id === id);
  if (!item) throw new Error(`Unknown item ${id} of ${program.id}`);
  return item;
}
