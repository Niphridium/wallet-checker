import type { Lang } from "@/lib/i18n";

export class PersonalListError extends Error {
  constructor(code: string, readonly entryId?: string) { super(code); }
}

export async function postPersonalList<T>(token: string, body: object): Promise<T> {
  const reply = await fetch("/api/lists", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await reply.json();
  if (!reply.ok) throw new PersonalListError(data.error, data.id);
  return data;
}

export function personalListErrorText(error: unknown, lang: Lang) {
  const ru = lang === "ru";
  const code = error instanceof PersonalListError ? error.message : "unavailable";
  switch (code) {
    case "duplicate_name": return ru ? "Список с таким названием уже есть." : "This list name is already in use.";
    case "invalid_address": return ru ? "Проверьте адрес основной сети TRON или BTC." : "Enter a valid TRON or BTC mainnet address.";
    case "invalid_input": return ru ? "Проверьте поля и длину текста." : "Check the fields and text length.";
    case "already_exists": return ru ? "Адрес уже есть в ваших списках." : "This address is already in your lists.";
    case "conflict": return ru ? "Запись была обновлена. Откройте актуальную версию перед изменением." : "This entry has changed. Open the latest version before editing.";
    case "not_found": return ru ? "Запись недоступна." : "The entry is unavailable.";
    case "list_limit": return ru ? "В списках уже 5000 активных адресов." : "Your lists already hold 5,000 active addresses.";
    case "invalid_csv": return ru ? "Проверьте колонки, формат CSV и лимит 1000 строк." : "Check the columns, CSV format and the 1,000-row limit.";
    case "too_large": return ru ? "Файл слишком большой." : "The file is too large.";
    case "rate_limit": return ru ? "Слишком много запросов. Повторите через минуту." : "Too many requests. Try again in a minute.";
    default: return ru ? "Действие не выполнено. Попробуйте ещё раз." : "The action failed. Try again.";
  }
}

export async function requestNamedList<T>(token: string, body: object, signal?: AbortSignal): Promise<T> {
  const reply = await fetch("/api/lists/named", {
    method: "POST", signal, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await reply.json();
  if (!reply.ok) throw new PersonalListError(result.error);
  return result;
}
