import { graphNav } from "@/programs/graph/nav";
import { marketNav } from "@/programs/market/nav";
import { relayNav } from "@/programs/relay/nav";

/**
 * Программы рабочего места — единственное место, где они стоят рядом (05-app.md §б). Программа появляется в переключателе
 * одной строкой здесь, когда у неё есть готовая страница. Меню — удобство, не защита (CA-1): страницы и маршруты закрывает
 * ownerRoute и список маршрутов.
 */
export const WORKSPACE_NAV = [graphNav, relayNav, marketNav] as const;

export type WorkspaceProgram = (typeof WORKSPACE_NAV)[number];
export type WorkspaceItem = WorkspaceProgram["items"][number];

/** «Сегодня» — первая страница после входа; ссылка у имени в верхней полосе. Вне меню программ. */
export const WORKSPACE_HOME = { href: "/account", label: { ru: "Сегодня", en: "Today" } } as const;

export type NavLocation = { program?: WorkspaceProgram; item?: WorkspaceItem };

/**
 * Откуда открыт кейс (`/cases/<id>?from=…`) и какой пункт тогда подсвечен. Закрытый список (CA-2): другое значение, пустое или
 * повторённое — то же, что его отсутствие. Путей и адресов параметр не несёт.
 */
const OPENED_FROM: ReadonlyMap<string, readonly [program: WorkspaceProgram["id"], item: WorkspaceItem["id"]]> = new Map([
  ["graphs", ["graph", "investigations"]],
]);

/**
 * Где мы: программа и пункт по адресу страницы (`/ru/radar` → Граф · Радар). Язык в начале пути необязателен, запрос и якорь
 * не важны. Только на странице кейса пункт зависит от `from`: кейс, открытый из «Расследований», остаётся в программе «Граф».
 */
export function currentNav(pathname: string, searchParams?: Pick<URLSearchParams, "getAll"> | null): NavLocation {
  const path = ("/" + pathname.split(/[?#]/, 1)[0].replace(/^\/(?:ru|en)(?=\/|$)/, "").replace(/^\/+|\/+$/g, "")).replace(/\/{2,}/g, "/");
  let best: { program: WorkspaceProgram; item: WorkspaceItem; length: number } | undefined;
  for (const program of WORKSPACE_NAV) {
    const items: readonly WorkspaceItem[] = program.items;
    for (const item of items) {
      const tabs: readonly { href: string }[] = "tabs" in item ? item.tabs : [];
      const match: readonly string[] = "match" in item ? item.match : [];
      for (const prefix of [item.href, ...tabs.map(tab => tab.href), ...match]) {
        if ((path === prefix || path.startsWith(prefix + "/")) && prefix.length > (best?.length ?? 0)) best = { program, item, length: prefix.length };
      }
    }
  }
  if (best?.item.id === "cases" && path !== "/cases") {
    const from = searchParams?.getAll("from") ?? [];
    const opened = from.length === 1 ? OPENED_FROM.get(from[0]) : undefined;
    if (opened) return itemLocation(...opened);
  }
  return best ? { program: best.program, item: best.item } : {};
}

function itemLocation(programId: WorkspaceProgram["id"], itemId: WorkspaceItem["id"]): NavLocation {
  const program = WORKSPACE_NAV.find(entry => entry.id === programId);
  const items: readonly WorkspaceItem[] = program?.items ?? [];
  const item = items.find(entry => entry.id === itemId);
  return program && item ? { program, item } : {};
}
