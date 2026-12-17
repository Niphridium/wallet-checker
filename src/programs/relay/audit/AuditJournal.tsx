"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { SignInPrompt } from "@/components/ui/EmptyState";
import { Field, Input } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { ACTION_LABELS, ACTOR_LABELS, auditDetail, type AuditCheck, type AuditHead, type AuditPage, type AuditRow } from "@/core/audit/model";
import { APPROVAL_LABEL, DISPOSITION_LABELS, PRIORITY_LABELS, type Priority, type StoredDisposition } from "@/core/codes";
import { LEGACY_STATUS_LABELS, legacyLines, readLegacyAlert } from "@/core/tasks/legacy";
import { REVIEWED, STATE_ONE, taskDispositionText, taskPath } from "@/core/tasks/model";
import { QUALITY_LABELS } from "@/core/evidence/run";
import { utcMinute } from "@/core/tasks/TaskList";
import { ownerJson } from "@/lib/api/client";
import { statusText } from "@/lib/cases/workspace-text";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { shortAddr } from "@/shared/short-addr";

type Pages = { rows: AuditRow[]; next: number | null; state: "loading" | "ready" | "more" | "error"; error: string };
const failed = (reason: unknown) => reason instanceof Error ? reason.message : "unavailable";

/** Pages of the owner's journal, all rows or one case's, newest first (api/audit, 50 rows a page). */
function useAuditPages(token: string, object?: string) {
  const [pages, setPages] = useState<Pages>({ rows: [], next: null, state: "loading", error: "" });
  const page = useCallback((cursor?: number) => ownerJson<AuditPage>(`/api/audit?${new URLSearchParams({
    ...(object && { object }), ...(cursor && { cursor: String(cursor) }) })}`, token), [object, token]);
  useEffect(() => {
    let live = true;
    page().then(first => { if (live) setPages({ rows: first.rows, next: first.next, state: "ready", error: "" }); },
      reason => { if (live) setPages(before => ({ ...before, state: "error", error: failed(reason) })); });
    return () => { live = false; };
  }, [page]);
  function more() {
    const cursor = pages.next;
    if (!cursor || pages.state === "more") return;
    setPages(before => ({ ...before, state: "more" }));
    page(cursor).then(added => setPages(before => ({ rows: [...before.rows, ...added.rows], next: added.next, state: "ready", error: "" })),
      reason => setPages(before => ({ ...before, state: "error", error: failed(reason) })));
  }
  return { ...pages, more };
}

/** States of a task and of a radar signal before the move (legacy.alert_status rows), for the lines «было → стало». */
const STATES: Record<string, Record<Lang, string>> = { ...STATE_ONE, ...LEGACY_STATUS_LABELS };

/**
 * What a row says besides its action: the version, the code with «одобрено автором», the reason, the format and its sums; for
 * tasks the states, the priority, the deadline, the case and the comment as typed. Every value is printed as text.
 */
export function detailLines(row: Pick<AuditRow, "action" | "detail">, lang: Lang): string[] {
  const ru = lang === "ru";
  const detail = auditDetail(row);
  const lines: string[] = [];
  const text = (value: unknown) => typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
  if (row.action === "signal.capped") {
    lines.push(detail.reason === "flood" ? (ru ? "Дневной запас новых задач исчерпан" : "The daily allowance of new tasks is used up")
      : (ru ? "Не хватило места" : "Space ran out"));
    return lines;
  }
  if (row.action === "legacy.alert") {
    const alert = readLegacyAlert({ alert: detail, history: [] });
    if (!alert) return lines;
    if (alert.wallet) lines.push(`${alert.wallet.chain === "bitcoin" ? "Bitcoin" : "TRON"} · ${alert.wallet.address}`);
    lines.push(`${ru ? "Состояние при переносе" : "State at the move"}: ${LEGACY_STATUS_LABELS[alert.status][lang]}`);
    if (alert.closeReason) lines.push(`${ru ? "Причина" : "Reason"}: ${alert.closeReason}`);
    if (alert.caseId) lines.push(`${ru ? "Кейс" : "Case"} ${alert.caseId.slice(0, 8)}`);
    lines.push(...legacyLines(alert, lang));
    return lines;
  }
  if (row.action === "market.import") {
    lines.push(ru ? `Ситуаций в файле: ${text(detail.items)} · новых сигналов: ${text(detail.stored)} · повторов: ${text(detail.duplicate)}`
      : `Situations in the file: ${text(detail.items)} · new signals: ${text(detail.stored)} · repeats: ${text(detail.duplicate)}`);
    lines.push(ru ? `Задач во «Входящих»: ${text(detail.tasks)}, из них новых: ${text(detail.opened)}` : `Inbox tasks: ${text(detail.tasks)}, new: ${text(detail.opened)}`);
    if (text(detail.sha256)) lines.push(`SHA-256 ${ru ? "файла" : "of the file"}: ${text(detail.sha256)}`);
    return lines;
  }
  // A line of a market file that no longer gives its sum (read_market_item): the line and the three sums of the file.
  if (row.action === "evidence.mismatch" && typeof detail.line === "number") {
    lines.push(`${ru ? "Строка файла" : "File line"} ${detail.line}`);
    for (const [key, label] of [["sha256", ru ? "файла при загрузке" : "of the file at upload"], ["computed", ru ? "файла сейчас" : "of the file now"],
      ["journal", ru ? "файла в журнале" : "of the file in the journal"], ["lineSha256", ru ? "строки при загрузке" : "of the line at upload"],
      ["lineComputed", ru ? "строки сейчас" : "of the line now"]]) {
      if (text(detail[key])) lines.push(`SHA-256 ${label}: ${text(detail[key])}`);
    }
    return lines;
  }
  if (row.action === "monitor.change") {
    lines.push(`${detail.change === "remove" ? (ru ? "Снят с радара" : "Removed from the radar") : (ru ? "Добавлен на радар" : "Added to the radar")}`
      + ` · ${text(detail.chain) === "bitcoin" ? "Bitcoin" : "TRON"} · ${text(detail.address)}`);
    return lines;
  }
  if (text(detail.version)) lines.push(`${ru ? "Версия" : "Version"} ${text(detail.version)}${text(detail.format) ? ` · ${text(detail.format).toUpperCase()}` : ""}`);
  const from = text(detail.from), to = text(detail.to);
  if (Object.hasOwn(STATES, from) && Object.hasOwn(STATES, to)) lines.push(`${ru ? "Состояние" : "State"}: ${STATES[from][lang]} → ${STATES[to][lang]}`);
  const code = text(detail.disposition) as StoredDisposition;
  if (code && Object.hasOwn(DISPOSITION_LABELS, code)) lines.push(`${ru ? "Код" : "Code"}: ${DISPOSITION_LABELS[code][lang]}`
    + `${detail.approval === "self" ? ` · ${APPROVAL_LABEL[lang]}` : ""}`);
  else if (text(detail.disposition) === REVIEWED) lines.push(`${ru ? "Код" : "Code"}: ${taskDispositionText(REVIEWED, lang)}`);
  if (text(detail.reason)) lines.push(`${ru ? "Причина" : "Reason"}: ${text(detail.reason)}`);
  const priority = text(detail.priority) as Priority;
  if ((row.action === "case.reopen" || row.action === "task.priority") && Object.hasOwn(PRIORITY_LABELS, priority)) {
    lines.push(`${ru ? "Важность" : "Priority"}: ${PRIORITY_LABELS[priority][lang]}`
      + `${text(detail.dueAt) ? ` · ${ru ? "срок" : "due"} ${fmtDateTime(text(detail.dueAt), lang)} UTC` : ""}`);
  } else if (text(detail.dueAt)) lines.push(`${ru ? "Срок" : "Due"}: ${fmtDateTime(text(detail.dueAt), lang)} UTC`);
  if (row.action === "task.open" && detail.kind === "todo" && text(detail.title)) lines.push(`${ru ? "Название" : "Title"}: ${text(detail.title)}`);
  if (row.action === "task.comment" && text(detail.text)) lines.push(text(detail.text));
  if (text(detail.case) && (row.action === "task.attach_case" || row.action === "task.open_case")) lines.push(`${ru ? "Кейс" : "Case"} ${text(detail.case).slice(0, 8)}`);
  if (row.action === "evidence.backfill") lines.push(ru ? `Версий кейсов: ${text(detail.caseVersions)} · отчётов: ${text(detail.reports)}`
    : `Case versions: ${text(detail.caseVersions)} · reports: ${text(detail.reports)}`);
  // Schemes and runs (D1a): the version, «одобрено автором», the comment of a rejection, the outcome of a run.
  if (row.action.startsWith("flow.") && text(detail.n)) lines.push(`${ru ? "Версия" : "Version"} ${text(detail.n)}`
    + `${detail.approval === "self" ? ` · ${APPROVAL_LABEL[lang]}` : ""}${text(detail.replaced) ? ` · ${ru ? "заменила версию" : "replaced version"} ${text(detail.replaced)}` : ""}`);
  if (row.action === "flow.reject" && text(detail.note)) lines.push(`${ru ? "Комментарий" : "Comment"}: ${text(detail.note)}`);
  if (row.action === "run.decision") lines.push(`${ru ? "Итог" : "Outcome"}: ${text(detail.outcome) || "—"} · ${ru ? "версия" : "version"} ${text(detail.n)}`
    + ` · ${QUALITY_LABELS[detail.quality === "complete" ? "complete" : "partial"][lang]}`);
  if (row.action === "list.change") lines.push(LIST_CHANGES[text(detail.op)]?.[lang] ?? text(detail.op));
  if (row.action === "list.change" && text(detail.entries)) lines.push(`${ru ? "Записей" : "Entries"}: ${text(detail.entries)}`);
  // The sums of what an export gave out (security review of C1, F5): the owner compares them with the downloaded file.
  if (row.action === "case.export" || row.action === "flow.export") for (const [key, label] of [["manifestSha256", ru ? "описи" : "of the manifest"],
    ["archiveSha256", ru ? "архива" : "of the archive"], ["fileSha256", ru ? "файла" : "of the file"]]) {
    if (text(detail[key])) lines.push(`SHA-256 ${label}: ${text(detail[key])}`);
  }
  return lines;
}

const LIST_CHANGES: Record<string, Record<Lang, string>> = {
  create: { ru: "Создан список", en: "List created" },
  add: { ru: "Добавлены записи", en: "Entries added" },
  expire: { ru: "Срок записи закончен", en: "Entry ended" },
  archive: { ru: "Список убран в архив, срок записей закончен", en: "List archived, its entries ended" },
};

/**
 * Where a row's object lives: a case, a task of «Входящие», an address of the radar, a scheme, a run, a personal list or an
 * upload of «Рынок».
 */
function objectLink(row: AuditRow, lang: Lang) {
  const ru = lang === "ru";
  const short = <span translate="no">{row.object_id.slice(0, 8)}</span>;
  if (row.object_kind === "case") return <a className="link" href={href(`/cases/${row.object_id}`, lang)}>{ru ? "кейс" : "case"} {short}</a>;
  if (row.object_kind === "task") return <a className="link" href={href(taskPath(row.object_id), lang)}>{ru ? "задача" : "task"} {short}</a>;
  if (row.object_kind === "monitor") return <a className="link" href={href(`/radar?wallet=${row.object_id}`, lang)}>{ru ? "адрес радара" : "radar address"} {short}</a>;
  if (row.object_kind === "flow") return <a className="link" href={href(`/flows/${row.object_id}`, lang)}>{ru ? "схема" : "scheme"} {short}</a>;
  if (row.object_kind === "run") return <a className="link" href={href(`/runs/${row.object_id}`, lang)}>{ru ? "запуск" : "run"} {short}</a>;
  if (row.object_kind === "list") return <a className="link" href={href(`/lists?${new URLSearchParams({ list: row.object_id })}`, lang)}>{ru ? "список" : "list"} {short}</a>;
  if (row.object_kind === "batch") return <a className="link" href={href(`/market?batch=${row.object_id}`, lang)}>{ru ? "загрузка рынка" : "market upload"} {short}</a>;
  return null;
}

/** Columns of the journal from 42 rem: when, what happened, who, the row and its hash. */
const JOURNAL_COLUMNS = "@2xl:grid-cols-[10rem_minmax(0,1fr)_4.5rem_9.5rem]";

/**
 * Rows of the journal as a table; on a narrow screen the action comes first and the time, the author and the row
 * follow on one line. The hash is shortened; the head of the journal prints it in full.
 */
function AuditList({ rows, lang, withObject }: { rows: AuditRow[]; lang: Lang; withObject?: boolean }) {
  const ru = lang === "ru";
  const dot = <span aria-hidden className="@2xl:hidden">·</span>;
  return <div className="@container">
    <div aria-hidden className={`hidden gap-x-4 border-b border-rule pb-2.5 @2xl:grid ${JOURNAL_COLUMNS}`}>
      {[ru ? "Когда (UTC)" : "When (UTC)", ru ? "Что сделано" : "What was done", ru ? "Кто" : "Who", ru ? "Строка" : "Row"]
        .map(label => <span key={label} className="type-caption text-ink-mute">{label}</span>)}
    </div>
    <ol className="divide-y divide-rule">
      {rows.map(row => {
        const object = withObject ? objectLink(row, lang) : null;
        return <li key={row.seq} className={`grid gap-x-4 gap-y-1 py-3 @2xl:py-3.5 ${JOURNAL_COLUMNS}`}>
          <div className="min-w-0 @2xl:col-start-2 @2xl:row-start-1">
            <p><span className="font-medium">{ACTION_LABELS[row.action]?.[lang] ?? row.action}</span>{object && <> · {object}</>}</p>
            {detailLines(row, lang).map(line => <p key={line} className="break-words text-sm">{line}</p>)}
          </div>
          <p className="type-meta flex flex-wrap gap-x-2 text-ink-soft @2xl:contents">
            <span className="@2xl:col-start-1 @2xl:row-start-1 @2xl:pt-1">{utcMinute(row.at, lang, true)}</span>{dot}
            <span className="@2xl:col-start-3 @2xl:row-start-1 @2xl:pt-1">{ACTOR_LABELS[row.actor_kind][lang]}</span>{dot}
            <span className="@2xl:col-start-4 @2xl:row-start-1 @2xl:pt-1" title={row.hash} translate="no">
              <span className="@2xl:hidden">{ru ? "строка " : "row "}</span>{row.seq} · {shortAddr(row.hash)}</span>
          </p>
        </li>;
      })}
    </ol>
  </div>;
}

function MoreRows({ next, state, lang, more }: { next: number | null; state: string; lang: Lang; more: () => void }) {
  const ru = lang === "ru";
  if (!next) return null;
  return <Button size="sm" className="mt-3" loading={state === "more"} loadingLabel={ru ? "Загружаем…" : "Loading…"} onClick={more}>
    {ru ? "Показать ещё" : "Show more"}</Button>;
}

function Hash({ head, lang }: { head: AuditHead; lang: Lang }) {
  return <p className="break-all font-mono text-sm" translate="no">{lang === "ru" ? "Строка" : "Row"} {head.seq} · {head.hash}</p>;
}

/**
 * «История» of one case: its rows of the journal, and the checksums of the shown version and of the newest row
 * (05-app.md, Relay → Кейс, «Контрольные суммы»).
 */
export function CaseHistory({ caseId, token, lang, version, versionSha256 }: { caseId: string; token: string; lang: Lang; version: number; versionSha256?: string | null }) {
  const ru = lang === "ru";
  const { rows, next, state, error, more } = useAuditPages(token, `case:${caseId}`);
  return (
    <section className="space-y-3 rounded-md border border-rule bg-surface p-5" aria-busy={state === "loading" || undefined}>
      <h3 className="type-h2">{ru ? "Журнал кейса" : "Case journal"}</h3>
      <p className="text-sm text-ink-soft">{ru ? "Кто и когда сохранял, закрывал, возвращал и выгружал кейс. Строки только добавляются."
        : "Who saved, closed, returned and exported the case, and when. Rows are only ever added."}</p>
      <div aria-live="polite">
        {state === "loading" && <p className="text-sm text-ink-soft">{ru ? "Загружаем историю…" : "Loading the history…"}</p>}
        {state === "error" && <Notice kind="error">{statusText(new Error(error), ru)}</Notice>}
      </div>
      {state !== "loading" && state !== "error" && (rows.length ? <AuditList rows={rows} lang={lang} />
        : <p className="text-sm text-ink-soft">{ru ? "Строк пока нет: кейс сохранён до появления журнала." : "No rows yet: the case was saved before the journal existed."}</p>)}
      <MoreRows next={next} state={state} lang={lang} more={more} />
      <Disclosure summary={ru ? "Контрольные суммы" : "Checksums"}>
        <div className="space-y-2 text-sm text-ink-soft">
          {versionSha256 && <><p>{ru ? `SHA-256 текста версии ${version}` : `SHA-256 of the text of version ${version}`}</p>
            <p className="break-all font-mono text-ink" translate="no">{versionSha256}</p></>}
          {rows[0] && <><p>{ru ? "Последняя строка журнала по кейсу" : "Newest journal row of the case"}</p><Hash head={rows[0]} lang={lang} /></>}
          <p>{ru ? "Те же суммы лежат в пакете ZIP: файл проверки сверяет их без сети." : "The ZIP package carries the same sums; the offline verifier checks them."}</p>
        </div>
      </Disclosure>
    </section>
  );
}

/** The answer of a check: the chain, and with a recorded head whether its row still has that hash (security review of C1, F4). */
function CheckResult({ check, lang }: { check: Check; lang: Lang }) {
  const ru = lang === "ru";
  if (check.failed) return <Notice kind="error">{check.failed}</Notice>;
  if (!check.ok) return <Notice kind="error" title={ru ? "Цепочка не сходится" : "The chain is broken"}>{ru
    ? `Первая строка, которая не сходится: ${check.brokenAt}. Строки до неё проверены: ${check.checked}.`
    : `First row that does not hold: ${check.brokenAt}. Rows before it checked: ${check.checked}.`}</Notice>;
  const row = check.recorded?.seq;
  if (check.expected === "differs") return <Notice kind="error" title={ru ? "Записанная голова не совпала" : "The recorded head does not match"}>{ru
    ? `У строки ${row} теперь другой хеш: журнал меняли после того, как вы его записали, или хеш записан с ошибкой.`
    : `Row ${row} now has another hash: the journal was changed after you wrote it down, or the hash was written down wrong.`}</Notice>;
  if (check.expected === "missing") return <Notice kind="error" title={ru ? "Записанной строки нет" : "The recorded row is missing"}>{ru
    ? `Строки ${row} в журнале нет: конец журнала убран, или номер записан с ошибкой.`
    : `There is no row ${row} in the journal: its end was removed, or the number was written down wrong.`}</Notice>;
  if (check.expected === "match") return <Notice kind="info" title={ru ? "Записанная голова на месте" : "The recorded head is in place"}>{ru
    ? `У строки ${row} тот же хеш, и вся цепочка сходится. Проверено строк: ${check.checked}.`
    : `Row ${row} has the same hash, and the whole chain holds. Rows checked: ${check.checked}.`}</Notice>;
  return <Notice kind="info" title={ru ? "Цепочка сходится" : "The chain holds"}>{ru
    ? `Проверено строк: ${check.checked}. Сверьте голову с записанной вне сайта: так видно, не убран ли конец журнала.`
    : `Rows checked: ${check.checked}. Check the head against the one you recorded outside the site: that shows whether the end was removed.`}</Notice>;
}

/** «Журнал» (Relay): every row of the owner, the check of the whole chain and its head to record outside the site. */
export function AuditJournal({ lang, url, publicKey }: { lang: Lang; url: string; publicKey: string }) {
  const ru = lang === "ru";
  const session = useBrowserSession(url, publicKey);
  const title = ru ? "Журнал" : "Journal";
  if (session === undefined) return <><PageHeader title={title} /><p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p></>;
  if (!session) return <><PageHeader title={title} /><SignInPrompt lang={lang} what={title} next="/audit" /></>;
  return <Journal key={session.user.id} token={session.access_token} lang={lang} />;
}

/** «Строка 120 · 3f2a…», «120:3f2a…» or «120 3f2a…»: the head as the owner wrote it down. */
function parseHead(text: string): AuditHead | null {
  const match = /^\s*(?:строка|row)?\s*([1-9]\d{0,14})\s*[·:]?\s*([0-9a-f]{64})\s*$/i.exec(text);
  return match ? { seq: Number(match[1]), hash: match[2].toLowerCase() } : null;
}

type Check = AuditCheck & { running?: boolean; failed?: string; recorded?: AuditHead };

function Journal({ token, lang }: { token: string; lang: Lang }) {
  const ru = lang === "ru";
  const { rows, next, state, error, more } = useAuditPages(token);
  const [check, setCheck] = useState<Check>();
  const [recorded, setRecorded] = useState("");
  const [recordedError, setRecordedError] = useState("");

  /** The whole chain from row 1; with a recorded head, the first call also says whether its row still has that hash. */
  async function verifyChain(expected?: AuditHead) {
    setCheck({ ok: true, checked: 0, next: 1, head: null, running: true, recorded: expected });
    let checked = 0;
    let found: AuditCheck["expected"];
    try {
      for (let from: number | null = 1; from;) {
        const query: Record<string, string> = expected && from === 1 ? { verify: "1", expect: `${expected.seq}:${expected.hash}` } : { verify: "1", from: String(from) };
        const page: AuditCheck = await ownerJson<AuditCheck>(`/api/audit?${new URLSearchParams(query)}`, token);
        found ??= page.expected;
        checked += page.checked;
        if (!page.ok || !page.next) return setCheck({ ...page, checked, expected: found, recorded: expected });
        from = page.next;
        setCheck({ ...page, checked, expected: found, running: true, recorded: expected });
      }
    } catch (reason) {
      setCheck({ ok: false, checked, next: null, head: null, failed: statusText(reason, ru) });
    }
  }

  function compare() {
    const expected = parseHead(recorded);
    setRecordedError(expected ? "" : ru ? "Введите номер строки и хеш из 64 знаков 0–9 и a–f, например «120 · 3f2a…»."
      : "Enter the row number and the 64-character hash of 0–9 and a–f, for example “120 · 3f2a…”.");
    if (expected) void verifyChain(expected);
  }

  const head = check?.head ?? (rows[0] ? { seq: rows[0].seq, hash: rows[0].hash } : null);
  return <>
    <PageHeader title={ru ? "Журнал" : "Journal"}
      purpose={ru ? "Каждая строка связана с предыдущей хешем: изменить или убрать строку незаметно нельзя."
        : "Each row is linked to the one before by a hash: no row can be changed or removed unnoticed."}
      action={<Button variant="primary" loading={check?.running && !check.recorded} loadingLabel={ru ? "Проверяем…" : "Checking…"}
        disabled={check?.running} onClick={() => void verifyChain()}>{ru ? "Проверить цепочку" : "Verify the chain"}</Button>} />
    <div className="space-y-5">
      <div aria-live="polite">
        {check && !check.running && <CheckResult check={check} lang={lang} />}
      </div>
      <Disclosure tone="panel" summary={ru ? "Голова журнала" : "Journal head"}>
        <div className="space-y-4 text-sm text-ink-soft">
          <div className="space-y-2">
            {head ? <Hash head={head} lang={lang} /> : <p>{ru ? "Строк пока нет." : "No rows yet."}</p>}
            <p>{ru ? "Запишите номер и хеш вне сайта, например в заметках телефона. Если хеш этой строки позже изменится или строк станет меньше, журнал правили."
              : "Write the number and the hash down outside the site, for example in a phone note. If this row's hash later changes or there are fewer rows, the journal was edited."}</p>
          </div>
          <form className="space-y-3" noValidate onSubmit={event => { event.preventDefault(); compare(); }}>
            <Field label={ru ? "Записанная голова" : "Recorded head"} error={recordedError || undefined}
              hint={ru ? "Номер строки и хеш, как вы их записали." : "The row number and the hash as you wrote them down."}>
              <Input mono name="head" autoComplete="off" spellCheck={false} value={recorded} onChange={event => setRecorded(event.target.value)} />
            </Field>
            <Button type="submit" loading={check?.running && !!check.recorded} loadingLabel={ru ? "Сверяем…" : "Checking…"} disabled={check?.running}>
              {ru ? "Сверить с записанной головой" : "Check a recorded head"}</Button>
          </form>
        </div>
      </Disclosure>
      <section className="rounded-card border border-rule bg-surface p-4 sm:p-5" aria-labelledby="journal-rows" aria-busy={state === "loading" || undefined}>
        <h2 id="journal-rows" className="type-h2 mb-3">{ru ? "Строки журнала" : "Journal rows"}</h2>
        <div aria-live="polite">
          {state === "loading" && <p className="mt-2 text-sm text-ink-soft">{ru ? "Загружаем журнал…" : "Loading the journal…"}</p>}
          {state === "error" && <Notice kind="error">{statusText(new Error(error), ru)}</Notice>}
        </div>
        {state !== "loading" && state !== "error" && (rows.length ? <AuditList rows={rows} lang={lang} withObject />
          : <p className="mt-2 text-sm text-ink-soft">{ru ? "Строк пока нет. Они появятся, когда вы сохраните, закроете или выгрузите кейс, разберёте задачу или измените радар."
            : "No rows yet. They appear when you save, close or export a case, work on a task or change the radar."}</p>)}
        <MoreRows next={next} state={state} lang={lang} more={more} />
      </section>
    </div>
  </>;
}
