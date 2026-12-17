import type { Chain } from "@/lib/risk/types";
import { shortAddr } from "@/shared/short-addr";

/**
 * The open task of a radar address in «Входящие»: its signals wait there (C2). Written out here, not taken from
 * src/core/tasks: the public report's graph reaches this file and never the core (core test 14).
 */
export type RadarTask = { id: string; state: "open" | "in_work"; signal_count: number; updated_at: string };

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
  task: RadarTask | null;
  cases: { id: string; title: string }[];
};

/** The tiles of the radar that filter its list (`?filter=`): a rise over 7 days, the high level, the paused addresses. */
export const RADAR_FILTERS = ["rise", "high", "paused"] as const;
export type RadarFilter = (typeof RADAR_FILTERS)[number];

/** The name of a radar address on screen: the owner's label, or the address shortened to its first 6 and last 4 characters. */
export function walletName(wallet: Pick<MonitoredWallet, "label" | "address">) {
  return wallet.label || shortAddr(wallet.address);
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
    case "signals_capped": return ru ? "Риск вырос, но сигнал не сохранён: дневной запас новых задач исчерпан или место закончилось. Подробности во «Входящих»; радар повторит проверку."
      : "The risk rose, but the signal was not saved: the daily task allowance is used up or space ran out. See «Inbox»; the radar checks again.";
    default: return ru ? "Действие не выполнено. Попробуйте ещё раз." : "The action failed. Please try again.";
  }
}

