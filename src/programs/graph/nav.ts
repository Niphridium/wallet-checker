import type { ProgramNav } from "@/shared/nav";

/** Меню программы «Граф» (05-app.md §б). Новый пункт — одна запись в конце `items`, новая вкладка — в конце `tabs` пункта. */
export const graphNav = {
  id: "graph", label: { ru: "Граф", en: "Graph" }, items: [
    { id: "check", label: { ru: "Проверить", en: "Check" }, href: "/analysis/wallet", icon: "check", match: ["/analysis"], tabs: [
      { id: "wallet", label: { ru: "Кошелёк", en: "Wallet" }, href: "/analysis/wallet" },
      { id: "transaction", label: { ru: "Транзакция", en: "Transaction" }, href: "/analysis/transaction" },
      { id: "batch", label: { ru: "Несколько адресов", en: "Several addresses" }, href: "/analysis/batch" },
      { id: "trace", label: { ru: "Связь адресов", en: "Address link" }, href: "/analysis/trace" },
      { id: "sanctions", label: { ru: "Санкции и метки", en: "Sanctions and labels" }, href: "/analysis/sanctions" },
    ] },
    { id: "investigations", label: { ru: "Расследования", en: "Investigations" }, href: "/graphs", icon: "investigations" },
    { id: "radar", label: { ru: "Радар", en: "Radar" }, href: "/radar", icon: "radar", tabs: [
      { id: "addresses", label: { ru: "Адреса", en: "Addresses" }, href: "/radar" },
      // Тот же список задач, что во «Входящих», с фильтром «радар» (05-app.md, «Поправки», 3).
      { id: "signals", label: { ru: "Сигналы", en: "Signals" }, href: "/radar?view=signals" },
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
} as const satisfies ProgramNav;
