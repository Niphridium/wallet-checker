import type { ProgramNav } from "@/shared/nav";

/**
 * Меню программы «Граф» (раскладка 17.12, «Карта»): не больше пяти пунктов, у страницы — свои сегменты из `tabs`, третьего слоя нет.
 * Новый пункт — одна запись в конце `items`, новая вкладка — в конце `tabs` пункта.
 */
export const graphNav = {
  id: "graph", label: { ru: "Граф", en: "Graph" }, items: [
    // Транзакция, несколько адресов, связь адресов и санкции — страницы под /analysis без своих сегментов; они тоже светят «Проверку».
    { id: "check", label: { ru: "Проверка", en: "Check" }, href: "/analysis/wallet", match: ["/analysis"] },
    { id: "investigations", label: { ru: "Расследования", en: "Investigations" }, href: "/graphs" },
    // Сигналы радара живут во «Входящих» (/inbox?source=radar): плитка «Сигналы» на странице радара ведёт туда.
    { id: "radar", label: { ru: "Радар", en: "Radar" }, href: "/radar" },
    { id: "reports", label: { ru: "Отчёты", en: "Reports" }, href: "/risk-reports",
      match: ["/address-history", "/analysis/fund-destinations", "/analysis/coinjoin"], tabs: [
        { id: "saved", label: { ru: "Сохранённые", en: "Saved" }, href: "/risk-reports" },
        { id: "history", label: { ru: "История", en: "History" }, href: "/analysis/history" },
        // Разборы: источники средств, куда ушли, CoinJoin — три страницы /analysis/<разбор>.
        { id: "analyses", label: { ru: "Разборы", en: "Analyses" }, href: "/analysis/fund-sources" },
      ] },
    { id: "lists", label: { ru: "Списки", en: "Lists" }, href: "/lists", tabs: [
      { id: "lists", label: { ru: "Мои списки", en: "My lists" }, href: "/lists" },
      { id: "labels", label: { ru: "Метки адресов", en: "Address labels" }, href: "/entities" },
    ] },
  ],
} as const satisfies ProgramNav;
