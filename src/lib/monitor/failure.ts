import type { RiskReport } from "@/lib/risk/types";

const reasons = {
  sources: ["Не удалось получить полные данные.", "Source data is incomplete."],
  ofac: ["Список OFAC недоступен или устарел.", "The OFAC list is unavailable or out of date."],
  tether: ["Не удалось проверить заморозку USDT.", "Could not check the USDT freeze status."],
  onchain: ["Не удалось получить данные блокчейна.", "Could not load blockchain data."],
  conflicts: ["Источники расходятся в данных о переводах.", "Transfer records disagree."],
  multiple: ["Недоступны несколько источников данных.", "Multiple data sources are unavailable."],
  lists: ["Не удалось сверить личные списки.", "Could not check personal lists."],
  baseline: ["Не удалось прочитать предыдущий отчёт.", "Could not read the previous report."],
  compare: ["Не удалось сравнить отчёты.", "Could not compare reports."],
  save: ["Не удалось подтвердить сохранение результата.", "Could not confirm that the result was saved."],
  retry: ["Не удалось подтвердить время повтора. Обновите данные.", "Could not confirm the retry time. Refresh the wallet."],
} as const;

export type MonitorFailure = keyof typeof reasons;

export function sourceFailure(report: Pick<RiskReport, "sources">): MonitorFailure {
  const errors = report.sources.filter(source => source.status !== "checked");
  if (errors.length > 1) return "multiple";
  const source = errors[0];
  switch (source?.id) {
    case "ofac_sdn": return "ofac";
    case "tether_blacklist": return "tether";
    case "onchain": return source.note.kind === "transfer_conflicts" ? "conflicts" : "onchain";
    default: return "sources";
  }
}

export function safeFailure(value: unknown): MonitorFailure | "unknown" {
  return typeof value === "string" && Object.hasOwn(reasons, value) ? value as MonitorFailure : "unknown";
}

export function failureText(value: unknown, ru: boolean, adding = false) {
  const code = safeFailure(value);
  const detail = code === "unknown" ? (ru ? "Проверка не завершилась." : "Check incomplete.") : reasons[code][ru ? 0 : 1];
  if (adding) return detail + (ru ? " Адрес не добавлен." : " The address was not added.");
  if (code === "retry" || code === "save") return detail;
  return detail + (ru ? " Предыдущий отчёт сохранён." : " The previous report was retained.");
}
