import type { ProgramNav } from "@/shared/nav";

/** Меню программы «Рынок» (05-app.md §б). На старте один пункт «Загрузки»; партия и ситуация — вложенные страницы `/market?batch=…`. */
export const marketNav = {
  id: "market", label: { ru: "Рынок", en: "Market" }, items: [
    { id: "uploads", label: { ru: "Загрузки", en: "Uploads" }, href: "/market", icon: "uploads" },
  ],
} as const satisfies ProgramNav;
