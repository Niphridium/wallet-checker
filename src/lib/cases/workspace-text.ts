import { GraphImportAddressError } from "@/lib/cases/graph-import";
import { href, type Lang } from "@/lib/i18n";
import { BRAND } from "@/lib/site/config";

export function statusText(error: unknown, ru: boolean): string {
  if (error instanceof GraphImportAddressError) {
    const prefix = ru ? `Адрес №${error.row}` : `Address #${error.row}`;
    if (error.reason === "duplicate") return ru ? `${prefix} повторяет адрес №${error.firstRow}.` : `${prefix} duplicates address #${error.firstRow}.`;
    if (error.reason === "chain") return ru ? `${prefix}: проверьте сеть в файле (TRON или BTC).` : `${prefix}: check the network in the file (TRON or BTC).`;
    return ru ? `${prefix}: проверьте полный адрес в файле.` : `${prefix}: check the full address in the file.`;
  }
  const code = error instanceof Error ? error.message : "";
  switch (code) {
    case "invalid_asset":
      return ru ? "Для TRON доступны переводы USDT, для Bitcoin — BTC." : "Choose USDT for TRON or BTC for Bitcoin.";
    case "invalid_period":
      return ru ? "Проверьте даты периода переводов." : "Check the transfer period dates.";
    case "history_window_limit":
      return ru ? "В пределах лимита страниц не удалось подтвердить историю за выбранный период. Сохранённая история доступна." : "The page limit was reached before history for this period could be confirmed. Your saved history is available.";
    case "history_changed":
      return ru ? "История сети изменилась. Сохранённую часть можно открыть. Для актуальной истории запустите новую проверку." : "Chain history changed. The stopped result is available. Start a new check for current history.";
    case "history_rate_limit":
      return ru ? "Источник ограничил частоту запросов (HTTP 429). Сбор остановлен. Через несколько секунд можно повторить запрос за тот же период." : "The source rate-limited requests (HTTP 429). Collection stopped. You can retry the same period after a short wait.";
    case "timeout":
      return ru ? "Время сбора истекло. Автоматические попытки закончились. Можно повторить проверку." : "Collection timed out. Automatic attempts ended. You can start another check.";
    case "history_unavailable":
      return ru ? "Не удалось получить продолжение истории. Сохранённая часть доступна. Повторите позже." : "Could not retrieve more history. The stopped result is available. Try again later.";
    case "case_locked":
      return ru ? "Кейс доступен для чтения. Для правок верните его из архива или переоткройте." : "This case is read-only. Restore or reopen it to edit.";
    case "collection_active":
      return ru ? "Идёт сбор данных. Изменить статус можно после окончания проверки." : "Collection is active. Change the status once the check finishes.";
    case "invalid_transition":
      return ru ? "Статус кейса уже изменился. Обновите страницу." : "The case status has changed. Reload the page.";
    case "conflict":
      return ru ? "На сервере есть более свежая версия. Ваши правки остались в черновике." : "A newer version exists on the server. Your edits are still in the draft.";
    case "invalid_address":
      return ru ? "Проверьте адреса TRON и BTC." : "Check the TRON and BTC addresses.";
    case "invalid_hash":
      return ru ? "Введите полный хеш транзакции из 64 шестнадцатеричных символов." : "Enter the full 64-character hexadecimal transaction hash.";
    case "import_format":
      return ru ? `Выберите JSON-досье или файл черновика ${BRAND.name.ru}.` : `Choose a ${BRAND.name.en} JSON dossier or draft file.`;
    case "import_size":
      return ru ? "JSON-файл должен быть не больше 8 МБ." : "The JSON file must be at most 8 MB.";
    case "case_limit":
      return ru ? "Достигнут лимит адресов или приложенных проверок." : "The case has reached its address or attached check limit.";
    case "deep_check_limit":
      return ru ? "В кейсе достигнут лимит глубоких проверок." : "This case has reached its deep check limit.";
    case "jobs_limit":
      return ru ? "Уже запущены четыре глубокие проверки. Дождитесь окончания одной из них." : "Four deep checks are already active. Wait for one to finish.";
    case "deep_check_active":
      return ru ? "Этот адрес уже проверяется. Статус появится здесь." : "This address is already being checked. Its status will appear here.";
    case "timeout":
      return ru ? "Истекло время выполнения. Можно запустить проверку снова." : "The check timed out. You can run it again.";
    case "path_missing":
      return ru ? "Этот путь не найден в текущей версии кейса." : "This path was not found in the current case version.";
    case "invalid_path_criteria":
      return ru ? "Проверьте актив, период и сумму для поиска пути." : "Check the asset, dates and amount for the path search.";
    case "path_limit":
      return ru ? "В кейсе достигнут лимит сохранённых путей." : "This case has reached its saved path limit.";
    case "receipt_mismatch":
      return ru ? "Сохранённые строки не удалось однозначно сопоставить с событиями успешной транзакции. Версия кейса сохранена без изменений." : "The saved rows could not be matched uniquely to a successful transaction. The case version is unchanged.";
    case "receipt_unavailable":
      return ru ? "TronGrid не вернул доступное подтверждение. Повторите позже." : "A receipt could not be retrieved from TronGrid. Try again later.";
    case "receipt_limit":
      return ru ? "В кейсе уже сохранено 40 подтверждений." : "This case already has 40 saved receipts.";
    case "package_size":
      return ru ? "Пакет превышает лимит скачивания. Используйте отдельные форматы досье." : "The package exceeds the download limit. Use the individual dossier formats.";
    case "case_storage_limit":
      return ru ? "Новая версия не сохранена: место для кейсов заполнено (100 МБ на аккаунт или общая отметка базы 400 МБ; занятость видна в «Кабинете»). Сохранённые версии доступны, ваши правки остались в черновике."
        : "The new version was not saved: case storage is full (100 MB per account or the 400 MB database mark; usage is shown under Account). Saved versions stay available, and your edits are still in the draft.";
    case "case_daily_limit":
      return ru ? "Новая версия не сохранена: сегодня в кейсы уже записано 20 МБ новых версий. Сохранить можно после 00:00\u00a0UTC, ваши правки остались в черновике."
        : "The new version was not saved: 20 MB of new case versions were already saved today. You can save after 00:00\u00a0UTC, and your edits are still in the draft.";
    case "case_size":
      return ru ? "Результат превышает доступный объём хранения в кейсе." : "This result exceeds the remaining storage space in the case.";
    case "rate_limit":
      return ru ? "Дневной лимит проверок исчерпан. Новые проверки — после 00:00\u00a0UTC." : "The daily check limit is used up. New checks start after 00:00\u00a0UTC.";
    case "stream_interrupted":
      return ru ? "Связь прервалась. Повторите запуск для того же адреса, чтобы проверить, сохранился ли результат." : "The connection was interrupted. Retry the same address to check whether the result was saved.";
    case "snapshot_missing":
      return ru ? "Отчёт не найден: ссылки на отчёт действуют до 7 дней. Проверьте адрес заново." : "Report not found: report links work for up to 7 days. Check the address again.";
    case "invalid_case":
      return ru ? "Проверьте название, длину заметок и количество адресов." : "Check the title, note length and number of addresses.";
    case "not_found":
      return ru ? "Кейс или версия не найдены." : "Case or version not found.";
    case "sign_in":
      return ru ? "Войдите в аккаунт заново." : "Sign in to your account again.";
    default:
      return ru ? "Действие не выполнено. Попробуйте ещё раз." : "The action failed. Please try again.";
  }
}
export function confirmedSaveText(version: number, current: number, ru: boolean) {
  if (version === current) return ru ? `Версия ${version} сохранена.` : `Version ${version} saved.`;
  return ru ? `Версия ${version} сохранена. Открыта актуальная версия ${current}.`
    : `Version ${version} saved. Showing the current version ${current}.`;
}
export function casePath(lang: Lang, id?: string) {
  return href(`/cases${id ? `/${id}` : ""}`, lang);
}
export function savedGraphPath(lang: Lang, id: string, version: number) {
  return `${casePath(lang, id)}?version=${version}#case-graph`;
}
export const lifecycleLabels = {
  close: ["Закрыть кейс", "Close case"], reopen: ["Переоткрыть кейс", "Reopen case"],
  archive: ["В архив", "Archive case"], restore: ["Вернуть из архива", "Restore from archive"],
};
export const lifecycleHistory = {
  close: ["Кейс закрыт", "Case closed"], reopen: ["Кейс переоткрыт", "Case reopened"],
  archive: ["Перемещён в архив", "Archived"], restore: ["Возвращён из архива", "Restored from archive"],
};
