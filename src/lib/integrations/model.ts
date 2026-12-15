export const integrationScopes = ["reports:read", "transactions:read", "transactions:check"] as const;
export type IntegrationScope = typeof integrationScopes[number];

export const integrationScopeLabels = {
  "reports:read": { ru: "Отчёты о риске", en: "Risk reports" },
  "transactions:read": { ru: "Анализы транзакций", en: "Transaction analyses" },
  "transactions:check": { ru: "Запуск проверки перевода", en: "Run transfer checks" },
} satisfies Record<IntegrationScope, { ru: string; en: string }>;
