/**
 * What api/market answers and how the pages say it (03-market.md «Маршруты»). Shared by the route (server.ts) and the
 * screens; pure, no storage. Every string in a view is a code, a number, a time or a sum: the file holds no free text.
 */
import type { MarketEnvelope } from "@/core/kinds/market";
import type { BundleHeader, BundleSituation } from "./contract";

/** An upload as list_market_batches gives it, 30 a page, newest first. */
export type BatchRow = {
  id: string;
  receivedAt: string;
  sha256: string;
  contract: string;
  dataKind: BundleHeader["dataKind"];
  basis: string;
  venue: string;
  observedFrom: string;
  observedUntil: string;
  items: number;
  counts: BundleHeader["counts"];
};
export type BatchPage = { rows: BatchRow[]; next: string | null };

/** The sums of an upload: the file now, as stored at the upload and as the journal wrote it; `matches` when all agree. */
export type BatchCheck = { matches: boolean; computed: string; stored: string; journal: string | null };

/** One situation line of an upload, with the task of «Входящие» that holds its signal. */
export type SituationRow = Pick<BundleSituation, "id" | "start" | "end" | "minutes" | "coverage" | "promote"> & {
  line: number;
  symbol: string;
  rules: string[];
  task: string | null;
};

/** An upload: its header facts and its lines. When the sums do not match, the lines are not read. */
export type BatchView = {
  batch: BatchRow;
  check: BatchCheck;
  header: Pick<BundleHeader, "engine" | "exportedAt" | "rules" | "selection" | "gaps"> | null;
  situations: SituationRow[];
};

/**
 * One line of an upload (read_market_item): its sums and the situation as the signal that was made of it, so the page says
 * the same as «Входящие». The minute series stays in the batch until the chart (MS2). No signal when the sums do not match.
 */
export type ItemView = {
  batch: string;
  line: number;
  items: number;
  receivedAt: string;
  check: BatchCheck & { line: { computed: string; stored: string } };
  signal: MarketEnvelope | null;
  task: string | null;
};

/** What an upload changed: the batch, its lines, new and repeated signals, the tasks they went to and how many are new. */
export type ImportAnswer =
  | { result: "imported"; batch: string; items: number; stored: number; duplicate: number; tasks: number; opened: number }
  | { result: "exists"; batch: string; items: number; receivedAt: string };

/** A UTC time as the file and the database write it (`…Z` or `…+00:00`) → `2026-11-02 14:37`. */
export function minuteText(time: string) {
  const iso = new Date(time).toISOString();
  return `${iso.slice(0, 10)}\u00a0${iso.slice(11, 16)}`;
}

/** A date in a heading does not break at its hyphens: they become U+2011, as in «SHA\u2011256» elsewhere on the site. */
export function headingDate(text: string) {
  return text.replace(/-/g, "\u2011");
}

/** From one minute to another: `2026-11-02 14:37–15:02`, with the second date only when the day changes. */
export function spanText(from: string, to: string) {
  const [start, end] = [minuteText(from), minuteText(to)];
  return start.slice(0, 10) === end.slice(0, 10) ? `${start}–${end.slice(11)}` : `${start} – ${end}`;
}

/** The answers of api/market the owner can act on, in words. `line` is the line of the file the answer is about. */
export function marketError(code: string, ru: boolean, line?: number) {
  const at = line ? (ru ? ` Строка ${line} файла.` : ` Line ${line} of the file.`) : "";
  switch (code) {
    case "too_large": return ru ? "Файл больше 1\u00a0МиБ. Выгрузите меньше ситуаций." : "The file is over 1\u00a0MiB. Export fewer situations.";
    case "digest_format": return ru ? "Вставьте сумму SHA-256: 64 знака из 0–9 и a–f." : "Paste the SHA-256 sum: 64 characters of 0–9 and a–f.";
    case "digest_mismatch": return ru ? "Сумма не совпала с файлом. Посчитайте её заново для этого файла и вставьте снова."
      : "The sum does not match the file. Compute it again for this file and paste it again.";
    case "bad_bytes": return ru ? "В файле есть знаки вне ASCII. Нужен файл скрипта выгрузки без правок." : "The file has characters outside ASCII. Use the export script's file without edits.";
    case "line_breaks": case "too_many_lines": case "line_too_large": case "not_json": case "unknown_contract": case "unknown_field":
    case "bad_value": case "unknown_rule": case "period": case "situation": case "counts":
      return (ru ? "Файл не подходит к формату market-bundle/1. Загрузите файл скрипта выгрузки без правок."
        : "The file does not fit the format market-bundle/1. Upload the export script's file without edits.") + at;
    case "data_kind": return (ru ? "Выдуманные данные — только с основанием synthetic и площадкой syn-…; публичные данные сайт пока не принимает."
      : "Invented data needs the basis synthetic and a syn-… venue; the site does not take public data yet.") + at;
    case "partial_high": return (ru ? "Неполные данные не могут быть сильным сигналом. Выгрузите файл заново." : "Incomplete data cannot be a strong signal. Export the file again.") + at;
    case "selection": return (ru ? "Отбор не по правилам версии 1: не больше 45 строк, 10 сильных и 40 остальных." : "The selection breaks version 1: at most 45 lines, 10 strong and 40 others.") + at;
    case "batch_limit": return ru ? "Сегодня уже 5 загрузок — предел суток. Продолжите после 00:00 UTC." : "5 uploads today, the daily limit. Continue after 00:00 UTC.";
    case "market_storage_limit": return ru ? "Часть «Рынок: партии» заполнена (40\u00a0МБ) или база у отметки 400\u00a0МБ: файл не сохранён. Сколько занято — в строке «Место в базе» на странице «Сегодня»."
      : "The «Market: batches» part is full (40\u00a0MB) or the database is at the 400\u00a0MB mark: the file was not saved. The «Database space» line on «Today» shows how much is used.";
    case "daily_allowance": return (ru ? "Дневной запас новых задач рынка исчерпан: 10 по сильным ситуациям и 40 по остальным. Файл не сохранён целиком; загрузите его завтра."
      : "The daily allowance of new market tasks is used up: 10 for strong situations and 40 for the others. The whole file was not saved; upload it tomorrow.") + at;
    case "signals_storage_limit": return ru ? "Место части «Сигналы и задачи» закончилось: файл не сохранён целиком. Сколько занято — в строке «Место в базе» на странице «Сегодня»."
      : "The «Signals and tasks» part is full: the whole file was not saved. The «Database space» line on «Today» shows how much is used.";
    case "audit_daily_limit": return ru ? "Сегодня записано 2000 действий — предел дня. Продолжите после 00:00 UTC." : "2,000 actions were recorded today, the daily limit. Continue after 00:00 UTC.";
    case "audit_storage_limit": return ru ? "База почти заполнена: новые действия не записываются. Сколько занято — в строке «Место в базе» на странице «Сегодня»."
      : "The database is almost full: new actions are not recorded. The «Database space» line on «Today» shows how much is used.";
    case "not_found": return ru ? "Такой загрузки нет среди ваших. Откройте её из списка загрузок." : "There is no such upload among yours. Open it from the list of uploads.";
    case "fresh_second_factor": case "second_factor": return ru ? "Нужен свежий код из приложения. Введите его и повторите." : "A fresh app code is needed. Enter it and try again.";
    case "sign_in": return ru ? "Войдите в аккаунт заново." : "Sign in to your account again.";
    default: return ru ? "Действие не выполнено. Попробуйте ещё раз." : "The action failed. Try again.";
  }
}
