import type { ProgramNav } from "@/shared/nav";

/**
 * Меню программы Relay (раскладка 17.12, «Карта»). «Помощник» в меню не стоит: он открывается из кейса, его страница /assistant
 * светит «Кейсы». Новый пункт — одна запись в конце `items`.
 */
export const relayNav = {
  id: "relay", label: { ru: "Relay", en: "Relay" }, items: [
    // «Входящие» первым: Relay открывается с них; их счётчик новых задач стоит у «Relay» на капсуле.
    { id: "inbox", label: { ru: "Входящие", en: "Inbox" }, href: "/inbox" },
    { id: "cases", label: { ru: "Кейсы", en: "Cases" }, href: "/cases", match: ["/assistant"] },
    { id: "flows", label: { ru: "Схемы", en: "Schemes" }, href: "/flows", tabs: [
      { id: "flows", label: { ru: "Схемы", en: "Schemes" }, href: "/flows" },
      { id: "runs", label: { ru: "Запуски", en: "Runs" }, href: "/runs" },
    ] },
    { id: "audit", label: { ru: "Журнал", en: "Journal" }, href: "/audit" },
  ],
} as const satisfies ProgramNav;
