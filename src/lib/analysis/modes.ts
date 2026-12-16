import type { Lang } from "@/lib/i18n";

/** Страницы /analysis/[mode]: четыре вкладки «Проверить» и три вкладки «Отчётов» (spec 5.2). */
export const analysisModes = ["wallet", "fund-sources", "fund-destinations", "coinjoin", "transaction", "sanctions", "trace"] as const;
export type AnalysisMode = typeof analysisModes[number];

/** Вкладки «Отчётов»: работают с сохранённым отчётом. */
export const reportModes = ["fund-sources", "fund-destinations", "coinjoin"] as const satisfies readonly AnalysisMode[];

/** Назначение страницы: одна строка под заголовком. */
export const analysisPurpose: Record<AnalysisMode, Record<Lang, string>> = {
  wallet: {
    ru: "Оценка риска адреса и её основания. Можно запустить обычную или глубокую проверку.",
    en: "Review an address's risk and its evidence with a standard or deep check.",
  },
  "fund-sources": {
    ru: "Выберите сохранённый отчёт, чтобы посмотреть входящие переводы и их отправителей.",
    en: "Choose a saved report to see incoming transfers and their senders.",
  },
  "fund-destinations": {
    ru: "Выберите сохранённый отчёт, чтобы увидеть прямых получателей и суммы исходящих переводов.",
    en: "Choose a saved report to see immediate recipients and amounts sent.",
  },
  coinjoin: {
    ru: "Выберите сохранённый отчёт по Bitcoin, чтобы найти транзакции для ручного разбора.",
    en: "Choose a saved Bitcoin report to find transactions for manual review.",
  },
  transaction: {
    ru: "Статус, участники и точные суммы перевода по хешу TRON или Bitcoin.",
    en: "Look up a TRON or Bitcoin transaction to see its status, participants and exact amounts.",
  },
  sanctions: {
    ru: "Точное совпадение адреса в OFAC SDN и ваших личных списках.",
    en: "Find an exact address match in OFAC SDN and your personal lists.",
  },
  trace: {
    ru: "Прямой перевод или путь через одного посредника в одной сети.",
    en: "Find a direct transfer or a path through one intermediary on the same network.",
  },
};
