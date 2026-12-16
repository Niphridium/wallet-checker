import type { Chain } from "@/lib/risk/types";

export const ALERT_STATUSES = ["new", "in_progress", "closed"] as const;
export type AlertStatus = typeof ALERT_STATUSES[number];
export const ALERT_PAGE_SIZE = 30;
export const ALERT_HISTORY_PAGE_SIZE = 20;
export const ALERT_CLOSE_REASON_MAX = 500;

export type MonitorAlert = {
  report_id?: string;
  id: string;
  case_id: string | null;
  status: AlertStatus;
  status_revision: number;
  close_reason: string | null;
  created_at: string;
  changes: {
    risk?: { before: string; after: string; previousScore?: number; score?: number };
    transactions?: string[];
    personalLists?: { before: number; after: number };
  };
  monitor: { address: string; chain: Chain };
};

export type AlertStatusChange = {
  revision: number;
  previous_status: AlertStatus;
  status: AlertStatus;
  reason: string | null;
  changed_at: string;
};

export const ALERT_LABELS = {
  new: { ru: "Новое", en: "New" },
  in_progress: { ru: "В работе", en: "In progress" },
  closed: { ru: "Закрыто", en: "Closed" },
};

export type MonitoredWallet = {
  id: string;
  chain: Chain;
  address: string;
  active: boolean;
  label: string | null;
  last_checked_at: string | null;
  next_check_at: string | null;
  last_error: string | null;
  report_id: string | null;
  level: "low" | "medium" | "high" | null;
  score: number | null;
  new_alerts: number;
  latest_alert: Pick<MonitorAlert, "id" | "status" | "created_at"> | null;
  cases: { id: string; title: string }[];
};

export function alertQueuePath(alert?: string, monitor?: string, status?: AlertStatus) {
  const query = new URLSearchParams();
  if (alert) query.set("alert", alert);
  if (monitor) query.set("monitor", monitor);
  if (!alert && status) query.set("status", status);
  return `/monitoring/alerts${query.size ? "?" + query : ""}#monitoring-alerts`;
}

export function monitorAddressPath(address: string) {
  return "/radar?" + new URLSearchParams({ address }).toString();
}

export function monitorActionError(code: string, ru: boolean) {
  switch (code) {
    case "monitor_stale": return ru ? "Проверка уже идёт или карточка изменилась. Обновите данные." : "A check is running or the wallet changed. Refresh the wallet.";
    case "monitor_failed": return ru ? "Проверка не завершилась. Предыдущий отчёт сохранён." : "Check incomplete. The previous report was retained.";
    case "monitor_limit": return ru ? "Можно отслеживать до 5 активных адресов. Приостановите один, чтобы освободить место." : "You can monitor up to 5 active addresses. Pause one to free a slot.";
    case "invalid_address": return ru ? "Проверьте адрес основной сети TRON или BTC." : "Enter a valid TRON or BTC mainnet address.";
    case "provider_error": return ru ? "Источник данных не завершил проверку. Адрес не добавлен. Попробуйте позже." : "A data source failed to complete the check. The address was not added. Try again later.";
    case "rate_limit": return ru ? "Дневной лимит проверок исчерпан. Новые проверки — после 00:00\u00a0UTC." : "The daily check limit is used up. New checks start after 00:00\u00a0UTC.";
    case "not_found": return ru ? "Адрес больше не доступен в списке." : "This address is no longer in the list.";
    default: return ru ? "Действие не выполнено. Попробуйте ещё раз." : "The action failed. Please try again.";
  }
}

