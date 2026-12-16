import type { ProgramNav } from "@/shared/nav";

/** Меню программы Relay (05-app.md §б). Новый пункт — одна запись в конце `items`. */
export const relayNav = {
  id: "relay", label: { ru: "Relay", en: "Relay" }, items: [
    { id: "cases", label: { ru: "Кейсы", en: "Cases" }, href: "/cases", icon: "cases" },
    { id: "assistant", label: { ru: "Помощник", en: "Assistant" }, href: "/assistant", icon: "assistant" },
    { id: "audit", label: { ru: "Журнал", en: "Journal" }, href: "/audit", icon: "audit" },
  ],
} as const satisfies ProgramNav;
