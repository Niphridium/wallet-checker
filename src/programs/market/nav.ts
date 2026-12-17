import type { ProgramNav } from "@/shared/nav";

/** Меню программы «Рынок» (05-app.md §б). Один пункт «Загрузки» — поэтому под капсулой нет ряда сегментов; партия и ситуация — вложенные страницы `/market?batch=…`. */
export const marketNav = {
  id: "market", label: { ru: "Рынок", en: "Market" }, items: [
    { id: "uploads", label: { ru: "Загрузки", en: "Uploads" }, href: "/market" },
  ],
} as const satisfies ProgramNav;
