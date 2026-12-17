import { DISPOSITION_LABELS, DISPOSITIONS, PRIORITY_LABELS, type Disposition, type Priority, type StoredDisposition } from "@/core/codes";
import { MARKET_TASK_LABEL, marketGroup } from "@/core/kinds/market";
import { SIGNAL_KIND_LABELS, SIGNAL_KINDS, subjectWallet, type SignalSeverity, type StoredSignal } from "@/core/signals/model";
import { chainLabel } from "@/lib/chains/chain";
import type { Lang } from "@/lib/i18n";
import type { Tone } from "@/lib/ui/palette";

/**
 * Tasks of «Входящие» (01-core-cases.md, «Задачи»; ADR-002), as core_tasks keeps them (20261217030000_core_signals_tasks.sql).
 * triage: the signals of one wallet, or the market situations of one pair and UTC day; todo: the owner's own; notice: what
 * the site tells the owner. Every change is made by
 * a SQL function that writes its journal row in the same transaction; this file only names and shows.
 */
export const TASK_STATES = ["open", "in_work", "done"] as const;
export type TaskState = (typeof TASK_STATES)[number];
export const TASK_KINDS = ["triage", "todo", "notice"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
/** A task closes with a code that needs no case; a suspicion opens a case first (C-24). */
export const TASK_CLOSE_CODES = DISPOSITIONS.filter(code => code !== "suspicion" && code !== "other_unfair_practice");
/** «Просмотрено» (wave R2): a task of radar signals below high closed without a verdict and without a reason (20261217060000_task_reviewed.sql). */
export const REVIEWED = "reviewed";
type TaskDisposition = Exclude<Disposition, "suspicion" | "other_unfair_practice"> | "not_recorded" | "acknowledged" | typeof REVIEWED;
/** Tasks on one page of the list (01-core-cases.md, «Маршруты ядра»). */
export const TASK_PAGE = 30;
/** The owner's own task: a title of 1 to 200 characters; a comment of 1 to 2,000. */
export const TODO_TITLE_MAX = 200;
export const COMMENT_MAX = 2000;

export type Task = {
  id: string;
  kind: TaskKind;
  source: string | null;
  origin_ref: string | null;
  title: string;
  state: TaskState;
  priority: Priority;
  due_at: string | null;
  case_id: string | null;
  disposition: TaskDisposition | null;
  prior_task_id: string | null;
  repeat: boolean;
  signal_count: number;
  max_severity: SignalSeverity | null;
  capped_count: number;
  rev: number;
  created_at: string;
  updated_at: string;
};
type TaskCounts = Record<TaskState, number>;
export type TaskPage = { rows: Task[]; counts: TaskCounts; badge: number; next: string | null };
/** A journal row of the task as read_core_task gives it; `detail` is the JSON text the hash covers. */
export type TaskHistoryRow = { seq: number; at: string; actor_kind: "owner" | "system"; action: string; detail: string };
export type TaskView = { task: Task; signals: StoredSignal[]; history: TaskHistoryRow[] };
/** A task linked to a case as the dossier prints it (read_case_tasks); `reason` is the last reason the owner gave to close or reopen it. */
export type CaseTask = Pick<Task, "id" | "kind" | "source" | "origin_ref" | "title" | "state" | "priority" | "disposition" | "signal_count"
  | "created_at" | "updated_at"> & { reason: string | null };

export const STATE_LABELS: Record<TaskState, Record<Lang, string>> = {
  open: { ru: "Новые", en: "New" }, in_work: { ru: "В работе", en: "In work" }, done: { ru: "Закрытые", en: "Closed" },
};
export const STATE_ONE: Record<TaskState, Record<Lang, string>> = {
  open: { ru: "Новая", en: "New" }, in_work: { ru: "В работе", en: "In work" }, done: { ru: "Закрыта", en: "Closed" },
};
/** Новая — серый, в работе — светло-оранжевый, закрыта — зелёный (docs/UI-RULES.ru.md). */
export const STATE_TONE: Record<TaskState, Tone> = { open: "neutral", in_work: "progress", done: "done" };
export const KIND_LABELS: Record<TaskKind, Record<Lang, string>> = {
  triage: { ru: "Сигналы", en: "Signals" }, todo: { ru: "Своя задача", en: "Own task" }, notice: { ru: "Уведомление", en: "Notice" },
};
const SOURCE_LABELS: Record<string, Record<Lang, string>> = { monitor: { ru: "Радар", en: "Radar" }, market: { ru: "Рынок", en: "Market" } };
const TASK_DISPOSITION_LABELS: Partial<Record<TaskDisposition, Record<Lang, string>>> = {
  acknowledged: { ru: "Прочитано", en: "Acknowledged" },
  reviewed: { ru: "Просмотрено", en: "Reviewed" },
};

/** The code a task was closed with, in words. */
export function taskDispositionText(code: TaskDisposition, lang: Lang) {
  return TASK_DISPOSITION_LABELS[code]?.[lang] ?? DISPOSITION_LABELS[code as StoredDisposition]?.[lang] ?? code;
}

/** What a notice says (C-36, C-38, C-39): `core:<what>:<day>` or `core:<flood|space>:<source>:<day>`. */
function noticeKind(task: Pick<Task, "kind" | "origin_ref">) {
  if (task.kind !== "notice" || !task.origin_ref) return null;
  const parts = task.origin_ref.split(":");
  if (parts[0] !== "core") return null;
  if (parts.length === 3 && (parts[1] === "factor_changed" || parts[1] === "space")) return parts[1];
  if (parts.length === 4 && parts[1] === "flood") return "flood" as const;
  if (parts.length === 4 && parts[1] === "space") return "capped_space" as const;
  return null;
}

/** The wallet of a triage task: its group key `wallet:<network>:<address>`. */
export function taskWallet(task: Pick<Task, "kind" | "origin_ref">) {
  return task.kind === "triage" && task.origin_ref ? subjectWallet(task.origin_ref) : null;
}

/** The pair and UTC day of a market triage task: its group key `market:<venue>:<pair>:<day>`. */
export function taskMarket(task: Pick<Task, "kind" | "origin_ref">) {
  return task.kind === "triage" && task.origin_ref ? marketGroup(task.origin_ref) : null;
}

/** A task not done whose deadline has passed. */
export function taskOverdue(task: Pick<Task, "state" | "due_at">) {
  return task.state !== "done" && !!task.due_at && Date.parse(task.due_at) < Date.now();
}

/** The title in the reader's words: the kind and wallet of signals, the pair and day of market situations, the notice, or the owner's own title as typed. */
export function taskTitle(task: Pick<Task, "kind" | "origin_ref" | "title" | "source">, lang: Lang) {
  const ru = lang === "ru";
  const wallet = taskWallet(task);
  if (wallet) {
    const kind = SIGNAL_KINDS.find(value => task.title.startsWith(value + " · "));
    return `${kind ? SIGNAL_KIND_LABELS[kind][lang] : KIND_LABELS.triage[lang]} · ${chainLabel(wallet.chain)} · ${wallet.address}`;
  }
  const market = taskMarket(task);
  if (market) return `${MARKET_TASK_LABEL[lang]} · ${market.symbol} · ${market.venue} · ${market.day}`;
  switch (noticeKind(task)) {
    case "factor_changed": return ru ? "Изменён второй фактор входа" : "The second sign-in factor changed";
    case "space": return ru ? "Место в базе заканчивается" : "Database space is running low";
    case "flood": return ru ? "Сигналы не сохранены: дневной запас задач исчерпан" : "Signals not saved: the daily task allowance is used up";
    case "capped_space": return ru ? "Сигналы не сохранены: место закончилось" : "Signals not saved: space ran out";
  }
  return task.title;
}

/** What to do about a notice, in two or three sentences. */
export function noticeText(task: Pick<Task, "kind" | "origin_ref" | "capped_count" | "source">, lang: Lang) {
  const ru = lang === "ru";
  const source = task.source ? SOURCE_LABELS[task.source]?.[lang] ?? task.source : "";
  switch (noticeKind(task)) {
    case "factor_changed": return ru
      ? "Код входа или ключ входа сменился, и сайт перестал пускать со старым. Если это сделали не вы, смените пароль и закрепите факторы заново на странице «Сегодня»."
      : "The sign-in code or key changed, and the site stopped accepting the old one. If it was not you, change the password and pin the factors again on «Today».";
    case "space": return ru
      ? "Одна из частей базы заполнена на 80 % или больше. Строка «Место в базе» на странице «Сегодня» показывает, какая; новые записи этой части остановятся у предела."
      : "One part of the database is 80 % full or more. The «Database space» line on «Today» shows which; new records of that part stop at the cap.";
    case "flood": return ru
      ? `Источник «${source}» открыл сегодня столько новых задач, сколько позволяет день: 10 по сильным сигналам и 40 по остальным. Не сохранено сигналов: ${task.capped_count}. Радар пришлёт их снова при следующей проверке.`
      : `Source «${source}» opened as many new tasks today as a day allows: 10 for strong signals and 40 for the others. Signals not saved: ${task.capped_count}. The radar sends them again on its next check.`;
    case "capped_space": return ru
      ? `Части «Сигналы и задачи» или всей базе не хватило места. Не сохранено сигналов: ${task.capped_count}. Радар пришлёт их снова, когда место появится.`
      : `The «Signals and tasks» part or the whole database ran out of space. Signals not saved: ${task.capped_count}. The radar sends them again once there is room.`;
  }
  return "";
}

/** Why the task has its priority (05-app.md, «Задача»: «Почему эта важность»). */
export function priorityReason(task: Pick<Task, "kind" | "priority" | "repeat" | "max_severity" | "source">, lang: Lang) {
  const ru = lang === "ru";
  if (task.kind === "triage" && task.source === "market") {
    const repeat = task.repeat && task.priority === "high";
    return ru
      ? `${repeat ? "Новая ситуация по паре и дню, чей кейс уже закрыт: такую задачу открывают с высокой важностью и сроком в один день. " : ""}`
        + "Силу ситуации ставит файл рынка (отбор, версия 1): сильная — высокая важность и срок 1 день; средняя — обычная, 7 дней; слабая — низкая, 20 дней. Сильная ситуация в задаче поднимает её важность. Неполные данные сильными не бывают."
      : `${repeat ? "A new situation of a pair and day whose case is closed: such a task opens as high with one day to the deadline. " : ""}`
        + "The market file sets the strength of a situation (selection, version 1): a strong one is high with 1 day; a medium one is normal with 7 days; a weak one is low with 20 days. A strong situation raises its task. Incomplete data is never strong.";
  }
  if (task.kind === "triage" && task.repeat && task.priority === "high") return ru
    ? "Новый сигнал по кошельку, чей кейс уже закрыт: такую задачу открывают с высокой важностью и сроком в один день. Кейс сам не открывается."
    : "A new signal on a wallet whose case is closed: such a task opens as high with one day to the deadline. The case is not reopened by itself.";
  if (task.kind === "triage") return ru
    ? "Сильный сигнал (новое совпадение со списком) — высокая важность и срок 1 день; средний (новый фактор или уровень) — обычная, 7 дней; слабый (рост балла) — низкая, 20 дней. Сильный сигнал в задаче поднимает её важность."
    : "A strong signal (a new list match) is high with 1 day; a medium one (a new factor or level) is normal with 7 days; a weak one (a score rise) is low with 20 days. A strong signal raises its task.";
  if (task.kind === "notice") return ru ? "Уведомления сайта о входе и о месте — высокие или обычные: их стоит прочитать в тот же день." : "Notices about sign-in and space are high or normal: read them the same day.";
  return ru ? `Важность своей задачи выбираете вы: сейчас «${PRIORITY_LABELS[task.priority].ru.toLowerCase()}».` : `You choose the priority of your own task: now «${PRIORITY_LABELS[task.priority].en.toLowerCase()}».`;
}

/** The address of a task in «Входящие»; `fromRadar` when the radar links here, so the way back leads to its tab «Сигналы». */
export function taskPath(id: string, fromRadar = false) {
  return `/inbox?task=${id}${fromRadar ? "&from=radar" : ""}`;
}

/** Answers of api/tasks the owner can act on, in words. */
export function taskError(code: string, ru: boolean) {
  switch (code) {
    case "task_changed": return ru ? "Задачу изменили в другой вкладке. Обновите страницу и повторите." : "The task changed in another tab. Reload and try again.";
    case "invalid_reason": return ru ? "Причина — от 20 до 2000 знаков." : "The reason needs 20 to 2,000 characters.";
    case "invalid_disposition": return ru ? "Выберите код закрытия." : "Choose a closing code.";
    case "needs_case": return ru ? "Подозрение закрывают в кейсе: откройте кейс из задачи." : "A suspicion is closed in a case: open a case from the task.";
    case "group_open": return ru ? "По этому кошельку или паре рынка уже есть открытая задача: продолжите в ней." : "This wallet or market pair already has an open task: continue there.";
    case "invalid_transition": return ru ? "Это действие недоступно в текущем состоянии задачи." : "This action is not available in the task's current state.";
    case "invalid_due": return ru ? "Срок — в будущем, не дальше чем через год." : "The deadline must be in the future, within a year.";
    case "invalid_priority": return ru ? "Выберите важность." : "Choose a priority.";
    case "invalid_title": return ru ? "Название — от 1 до 200 знаков." : "The title needs 1 to 200 characters.";
    case "invalid_comment": return ru ? "Комментарий — от 1 до 2000 знаков." : "A comment needs 1 to 2,000 characters.";
    case "comment_limit": return ru ? "К одной задаче — не больше 50 комментариев в день." : "At most 50 comments a day on one task.";
    case "todo_limit": return ru ? "Открытых своих задач уже 200. Закройте несколько." : "There are already 200 open own tasks. Close some first.";
    case "audit_daily_limit": return ru ? "Сегодня записано 2000 действий — предел дня. Продолжите после 00:00 UTC." : "2,000 actions were recorded today, the daily limit. Continue after 00:00 UTC.";
    case "audit_storage_limit": return ru ? "База почти заполнена: новые действия не записываются." : "The database is almost full: new actions are not recorded.";
    case "case_storage_limit": return ru ? "Место для кейсов закончилось." : "Case storage is full.";
    case "signals_storage_limit": return ru ? "Место части «Сигналы и задачи» закончилось: новая задача не записана. Сколько занято — в строке «Место в базе» на странице «Сегодня»."
      : "The «Signals and tasks» part is full: the new task was not saved. The «Database space» line on «Today» shows how much is used.";
    case "not_found": return ru ? "Задача не найдена." : "Task not found.";
    default: return ru ? "Действие не выполнено. Попробуйте ещё раз." : "The action failed. Try again.";
  }
}
