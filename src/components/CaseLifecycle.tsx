"use client";

import { useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Badge } from "@/components/ui/Badge";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { APPROVAL_LABEL, DISPOSITION_LABELS, DISPOSITIONS, DUE_DAYS, NEEDS_EVIDENCE, PRIORITIES, PRIORITY_LABELS, PRIORITY_TONE, REASON_LENGTH,
  SELF_APPROVED, STATUS_LABELS, STATUS_TONE, reasonFits, reasonHasControl, type Disposition, type Priority } from "@/core/codes";
import { caseHeader, caseOverdue } from "@/core/cases/decision";
import type { CaseListItem } from "@/lib/cases/model";
import { fmtDate, type Lang } from "@/lib/i18n";

/** A change of the case header as the lifecycle route takes it; the page adds the revision it shows (ADR-003). */
export type LifecycleRequest =
  | { action: "close"; disposition: Disposition; reason: string }
  | { action: "reopen"; reason: string; priority: Priority; dueAt?: string }
  | { action: "archive" }
  | { action: "restore" };
export type LifecycleDialog = "close" | "reopen" | "archive";

/** Status, closing code with «одобрено автором», or importance and deadline of a case in work. */
export function CaseHeaderBadges({ item, lang }: { item: CaseListItem; lang: Lang }) {
  const ru = lang === "ru";
  const header = caseHeader(item);
  const code = header.status === "closed" ? header.disposition : null;
  return <>
    <Badge tone={STATUS_TONE[header.status]}>{STATUS_LABELS[header.status][lang]}</Badge>
    {header.archived && <Badge tone="neutral">{ru ? "В архиве" : "Archived"}</Badge>}
    {code && <Badge tone={SELF_APPROVED.some(entry => entry === code) ? "negative" : "neutral"}>{DISPOSITION_LABELS[code][lang]}</Badge>}
    {code && SELF_APPROVED.some(entry => entry === code) && <Badge tone="neutral">{APPROVAL_LABEL[lang]}</Badge>}
    {header.status === "in_work" && <Badge tone={PRIORITY_TONE[header.priority]}>
      {ru ? "Важность" : "Priority"}: {PRIORITY_LABELS[header.priority][lang]}</Badge>}
    {header.status === "in_work" && header.due_at && <Badge tone={caseOverdue(header) ? "critical" : "neutral"}>
      {caseOverdue(header) ? (ru ? "Срок прошёл" : "Overdue") : (ru ? "Срок" : "Due")}: {fmtDate(Date.parse(header.due_at), lang)}</Badge>}
  </>;
}

/** A count in the reader's language: 2 000 or 2,000. */
const count = (value: number, lang: Lang) => value.toLocaleString(lang);

/**
 * The window of a header change (rule 14): closing asks for a code and a reason, a return to work for a reason, the
 * importance and an optional deadline; archiving names the case. `error` is the server's answer, shown inside the window.
 * With fields the browser puts the focus on the first field, not on «Отмена»; Esc and «Отмена» still change nothing.
 */
export function CaseLifecycleDialog({ open, title, busy, error, lang, onCancel, onSubmit }: {
  open?: LifecycleDialog; title: string; busy: boolean; error: string; lang: Lang; onCancel: () => void; onSubmit: (request: LifecycleRequest) => void;
}) {
  const ru = lang === "ru";
  const [code, setCode] = useState<Disposition | "">("");
  const [reason, setReason] = useState("");
  const [priority, setPriority] = useState<Priority>("normal");
  const [due, setDue] = useState("");
  const [checked, setChecked] = useState(false);
  const codeField = useRef<HTMLSelectElement>(null);
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const max = count(REASON_LENGTH.max, lang), now = count([...reason.trim()].length, lang);
  const codeError = checked && open === "close" && !code ? (ru ? "Выберите код закрытия." : "Choose a closing code.") : undefined;
  const reasonError = !checked || open === "archive" || reasonFits(reason) ? undefined
    : reasonHasControl(reason) ? (ru ? "Уберите служебные знаки, например табуляцию: можно обычный текст и переносы строк."
      : "Remove control characters such as tabs: plain text and line breaks are fine.")
    : ru ? `Нужно от ${REASON_LENGTH.min} до ${max} знаков, сейчас ${now}.` : `Use ${REASON_LENGTH.min} to ${max} characters; now ${now}.`;
  const codeHint = code && SELF_APPROVED.includes(code)
    ? (ru ? `Решение подпишется: «${APPROVAL_LABEL.ru}». Нужен сохранённый вывод во вкладке «Заметки и вывод».`
      : `The decision is signed “${APPROVAL_LABEL.en}”. It needs the conclusion saved under Notes and conclusion.`)
    : code && NEEDS_EVIDENCE.includes(code)
      ? (ru ? "Нужно доказательство в текущей версии: проверка, глубокая проверка или сохранённый путь." : "It needs evidence in the current version: a check, a deep check or a saved path.")
      : (ru ? "Код из списка версии 2. Он остаётся в журнале и в каждой выгрузке." : "A code of list version 2. It stays in the journal and in every export.");

  function close() {
    setChecked(false);
    onCancel();
  }
  // A refused field gets the focus, the first one from the top (the code, then the reason).
  function submit() {
    setChecked(true);
    if (open === "archive") return onSubmit({ action: "archive" });
    if (open === "close" && !code) return codeField.current?.focus();
    if (!reasonFits(reason)) return reasonField.current?.focus();
    if (open === "close" && code) onSubmit({ action: "close", disposition: code, reason: reason.trim() });
    if (open === "reopen") onSubmit({ action: "reopen", reason: reason.trim(), priority, ...(due && { dueAt: `${due}T23:59:00Z` }) });
  }

  const reasonInput = <Field label={ru ? "Причина" : "Reason"} required error={reasonError} hint={ru
    ? `От ${REASON_LENGTH.min} до ${max} знаков, без личных данных. После сохранения текст не меняется.`
    : `${REASON_LENGTH.min} to ${max} characters, no personal data. The text cannot be changed once saved.`}>
    <Textarea ref={reasonField} name="reason" autoComplete="off" rows={4} maxLength={REASON_LENGTH.max} value={reason} disabled={busy}
      onChange={event => setReason(event.target.value)} />
  </Field>;
  return (
    <ConfirmDialog lang={lang} open={Boolean(open)} busy={busy} cancelLabel={ru ? "Отмена" : "Cancel"} tone={open === "reopen" ? "primary" : "danger"}
      title={open === "archive" ? (ru ? `Отправить в архив «${title}»?` : `Archive “${title}”?`)
        : open === "reopen" ? (ru ? `Вернуть в работу «${title}»?` : `Return “${title}” to work?`)
          : (ru ? `Закрыть кейс «${title}»?` : `Close “${title}”?`)}
      confirmLabel={open === "archive" ? (ru ? "В архив" : "Archive") : open === "reopen" ? (ru ? "Вернуть в работу" : "Return to work") : (ru ? "Закрыть кейс" : "Close case")}
      onCancel={close} onConfirm={submit}>
      <div className="space-y-4">
        {open === "archive" && <p>{ru ? "Кейс станет доступен только для чтения. Вернуть его можно в меню «Ещё»." : "The case becomes read-only. You can undo this from the More menu."}</p>}
        {open === "close" && <>
          <p>{ru ? "Кейс станет доступен только для чтения. Код и причина попадут в журнал и в каждую выгрузку." : "The case becomes read-only. The code and the reason go to the journal and to every export."}</p>
          <Field label={ru ? "Код закрытия" : "Closing code"} required hint={codeHint} error={codeError}>
            <Select ref={codeField} name="disposition" value={code} disabled={busy} onChange={event => setCode(event.target.value as Disposition | "")}>
              <option value="">{ru ? "Выберите код" : "Choose a code"}</option>
              {DISPOSITIONS.map(entry => <option key={entry} value={entry}>{DISPOSITION_LABELS[entry][lang]}</option>)}
            </Select>
          </Field>
          {reasonInput}
        </>}
        {open === "reopen" && <>
          <p>{ru ? "Код закрытия уйдёт из шапки и останется в журнале." : "The closing code leaves the header and stays in the journal."}</p>
          {reasonInput}
          <Field label={ru ? "Важность" : "Priority"} hint={ru ? `Срок по умолчанию: высокая — ${DUE_DAYS.high} день, обычная — ${DUE_DAYS.normal} дней, низкая — ${DUE_DAYS.low} дней.`
            : `Default deadline: high ${DUE_DAYS.high} day, normal ${DUE_DAYS.normal} days, low ${DUE_DAYS.low} days.`}>
            <Select name="priority" value={priority} disabled={busy} onChange={event => setPriority(event.target.value as Priority)}>
              {PRIORITIES.map(entry => <option key={entry} value={entry}>{PRIORITY_LABELS[entry][lang]}</option>)}
            </Select>
          </Field>
          <Field label={ru ? "Срок" : "Deadline"} optionalLabel={ru ? "необязательно" : "optional"}
            hint={ru ? "Пусто — по важности. Срок — конец выбранного дня по UTC, не дальше года." : "Empty: by priority. The deadline is the end of the chosen day in UTC, within a year."}>
            <Input type="date" name="due" autoComplete="off" value={due} disabled={busy} onChange={event => setDue(event.target.value)} />
          </Field>
        </>}
        {error && <Notice kind="error" live>{error}</Notice>}
      </div>
    </ConfirmDialog>
  );
}
