import { PRIORITY_LABELS } from "@/core/codes";
import { readSignal, signalHeading, signalLines, subjectWallet } from "@/core/signals/model";
import type { Lang } from "@/lib/i18n";
import type { GraphXlsxSheet } from "@/lib/risk/graph-xlsx";
import type { Chain } from "@/lib/risk/types";
import { chainLabel } from "@/lib/chains/chain";
import { KIND_LABELS, STATE_ONE, taskDispositionText, taskTitle, taskWallet, type CaseTask } from "./model";

/** A signal the case cites: its exact body and the sum of that body, with its evidence number (requirement 6). */
export type DossierSignal = { id: string; reference?: string; receivedAt: string; sha256: string; body: string };

/**
 * One task or signal of a case as the PDF, CSV and XLSX print it, in the same words. The title and the reason of a task
 * are the owner's text and the facts of a signal may hold a public list's entry name: all of them stay text, exactly as
 * written (core test 11); each format escapes them its own way and the CSV neutralises a leading formula sign.
 */
export type TaskSignalLine = {
  type: "task" | "signal";
  id: string;
  at: string;
  chain?: Chain;
  address?: string;
  reference?: string;
  /** The title of a task; the kind and strength of a signal. */
  label: string;
  /** The kind, state, decision, priority and signal count of a task; empty for a signal. */
  status: string;
  /** The reason the owner gave to close or reopen a task; the facts of a signal, one per line. */
  text: string[];
  sha256?: string;
};

export function taskSignalLines(tasks: readonly CaseTask[], signals: readonly DossierSignal[], lang: Lang): TaskSignalLine[] {
  const ru = lang === "ru";
  const lines: TaskSignalLine[] = tasks.map(task => {
    const wallet = taskWallet(task);
    return {
      type: "task", id: task.id, at: task.created_at, ...(wallet && { chain: wallet.chain, address: wallet.address }), label: taskTitle(task, lang),
      status: [KIND_LABELS[task.kind][lang], STATE_ONE[task.state][lang], task.disposition && taskDispositionText(task.disposition, lang),
        `${ru ? "важность" : "priority"} ${PRIORITY_LABELS[task.priority][lang].toLowerCase()}`,
        task.kind === "triage" && `${ru ? "сигналов" : "signals"} ${task.signal_count}`].filter(Boolean).join(" · "),
      text: task.reason ? [task.reason] : [],
    };
  });
  for (const signal of signals) {
    const envelope = readSignal({ id: signal.id, received_at: signal.receivedAt, body: signal.body, sha256: signal.sha256 }).envelope;
    const wallet = envelope && subjectWallet(envelope.groupKey);
    lines.push({
      type: "signal", id: signal.id, at: signal.receivedAt, ...(wallet && { chain: wallet.chain, address: wallet.address }),
      ...(signal.reference && { reference: signal.reference }), label: signalHeading(envelope, lang), status: "",
      text: envelope ? signalLines(envelope, lang) : [], sha256: signal.sha256,
    });
  }
  return lines;
}

/** The XLSX sheet «Задачи и сигналы»: every value a text cell, never a formula. */
export function taskSignalSheet(lines: readonly TaskSignalLine[], lang: Lang): GraphXlsxSheet | undefined {
  if (!lines.length) return undefined;
  const ru = lang === "ru";
  return {
    name: ru ? "Задачи и сигналы" : "Tasks and signals",
    headers: ru ? ["Вид", "Номер", "ID", "Дата UTC", "Сеть", "Адрес", "Задача или сигнал", "Состояние", "Причина или факты", "SHA-256"]
      : ["Type", "Reference", "ID", "Date UTC", "Network", "Address", "Task or signal", "State", "Reason or facts", "SHA-256"],
    rows: lines.map(line => [line.type === "task" ? (ru ? "Задача" : "Task") : (ru ? "Сигнал" : "Signal"), line.reference ?? null, line.id, line.at,
      line.chain ? chainLabel(line.chain) : null, line.address ?? null, line.label, line.status || null, line.text.join("\n") || null, line.sha256 ?? null]),
    widths: [10, 10, 40, 26, 10, 45, 60, 50, 80, 66],
  };
}
