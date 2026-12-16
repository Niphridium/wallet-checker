"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { SignInPrompt } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { ACTION_LABELS, ACTOR_LABELS, auditDetail, type AuditCheck, type AuditHead, type AuditPage, type AuditRow } from "@/core/audit/model";
import { APPROVAL_LABEL, DISPOSITION_LABELS, PRIORITY_LABELS, type Priority, type StoredDisposition } from "@/core/codes";
import { STATE_ONE, taskPath } from "@/core/tasks/model";
import { ownerJson } from "@/lib/api/client";
import { statusText } from "@/lib/cases/workspace-text";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";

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

/** States of a task and of a radar alert before the move, for the lines «было → стало». */
const STATES: Record<string, Record<Lang, string>> = {
  ...STATE_ONE, new: { ru: "Новый", en: "New" }, in_progress: { ru: "В работе", en: "In progress" }, closed: { ru: "Закрыт", en: "Closed" },
};

/**
 * What a row says besides its action: the version, the code with «одобрено автором», the reason, the format; for tasks the
 * states, the priority, the deadline, the case and the comment as typed. Every value is printed as text.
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
  return lines;
}

/** Where a row's object lives: a case, a task of «Входящие» or an address of the radar. */
function objectLink(row: AuditRow, lang: Lang) {
  const ru = lang === "ru";
  const short = <span translate="no">{row.object_id.slice(0, 8)}</span>;
  if (row.object_kind === "case") return <a className="link" href={href(`/cases/${row.object_id}`, lang)}>{ru ? "кейс" : "case"} {short}</a>;
  if (row.object_kind === "task") return <a className="link" href={href(taskPath(row.object_id), lang)}>{ru ? "задача" : "task"} {short}</a>;
  if (row.object_kind === "monitor") return <a className="link" href={href(`/radar?wallet=${row.object_id}`, lang)}>{ru ? "адрес радара" : "radar address"} {short}</a>;
  return null;
}

function AuditList({ rows, lang, withObject }: { rows: AuditRow[]; lang: Lang; withObject?: boolean }) {
  const ru = lang === "ru";
  return (
    <ol className="divide-y divide-rule">
      {rows.map(row => <li key={row.seq} className="py-3">
        <p className="font-medium">{ACTION_LABELS[row.action]?.[lang] ?? row.action}</p>
        <p className="text-sm text-ink-soft">{fmtDateTime(row.at, lang, true)}&nbsp;UTC · {ACTOR_LABELS[row.actor_kind][lang]} · {ru ? "строка" : "row"} {row.seq}
          {withObject && objectLink(row, lang) && <> · {objectLink(row, lang)}</>}
        </p>
        {detailLines(row, lang).map(line => <p key={line} className="break-words text-sm">{line}</p>)}
      </li>)}
    </ol>
  );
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
      <h3 className="font-semibold">{ru ? "Журнал кейса" : "Case journal"}</h3>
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

/** «Журнал» (Relay): every row of the owner, the check of the whole chain and its head to record outside the site. */
export function AuditJournal({ lang, url, publicKey }: { lang: Lang; url: string; publicKey: string }) {
  const ru = lang === "ru";
  const session = useBrowserSession(url, publicKey);
  const title = ru ? "Журнал" : "Journal";
  if (session === undefined) return <><PageHeader title={title} /><p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p></>;
  if (!session) return <><PageHeader title={title} /><SignInPrompt lang={lang} what={title} next="/audit" /></>;
  return <Journal key={session.user.id} token={session.access_token} lang={lang} />;
}

function Journal({ token, lang }: { token: string; lang: Lang }) {
  const ru = lang === "ru";
  const { rows, next, state, error, more } = useAuditPages(token);
  const [check, setCheck] = useState<AuditCheck & { running?: boolean; failed?: string }>();

  async function verifyChain() {
    setCheck({ ok: true, checked: 0, next: 1, head: null, running: true });
    let checked = 0;
    try {
      for (let from: number | null = 1; from;) {
        const page: AuditCheck = await ownerJson<AuditCheck>(`/api/audit?${new URLSearchParams({ verify: "1", from: String(from) })}`, token);
        checked += page.checked;
        if (!page.ok || !page.next) return setCheck({ ...page, checked });
        from = page.next;
        setCheck({ ...page, checked, running: true });
      }
    } catch (reason) {
      setCheck({ ok: false, checked, next: null, head: null, failed: statusText(reason, ru) });
    }
  }

  const head = check?.head ?? (rows[0] ? { seq: rows[0].seq, hash: rows[0].hash } : null);
  return <>
    <PageHeader title={ru ? "Журнал" : "Journal"}
      purpose={ru ? "Все действия с кейсами, задачами и адресами радара по порядку. Каждая строка связана с предыдущей хешем: изменить или убрать строку незаметно нельзя."
        : "Every action on cases, tasks and radar addresses in order. Each row is linked to the one before by a hash, so no row can be changed or removed unnoticed."}
      action={<Button variant="primary" loading={check?.running} loadingLabel={ru ? "Проверяем…" : "Checking…"} onClick={() => void verifyChain()}>
        {ru ? "Проверить цепочку" : "Verify the chain"}</Button>} />
    <div className="space-y-5">
      <div aria-live="polite">
        {check && !check.running && (check.failed ? <Notice kind="error">{check.failed}</Notice>
          : check.ok ? <Notice kind="info" title={ru ? "Цепочка сходится" : "The chain holds"}>{ru
            ? `Проверено строк: ${check.checked}. Сравните голову ниже с записанной вне сайта: так видно, не убран ли конец журнала.`
            : `Rows checked: ${check.checked}. Compare the head below with the one you recorded outside the site: that shows whether the end was removed.`}</Notice>
            : <Notice kind="error" title={ru ? "Цепочка не сходится" : "The chain is broken"}>{ru
              ? `Первая строка, которая не сходится: ${check.brokenAt}. Строки до неё проверены: ${check.checked}.`
              : `First row that does not hold: ${check.brokenAt}. Rows before it checked: ${check.checked}.`}</Notice>)}
      </div>
      <Disclosure tone="panel" summary={ru ? "Голова журнала" : "Journal head"}>
        <div className="space-y-2 text-sm text-ink-soft">
          {head ? <Hash head={head} lang={lang} /> : <p>{ru ? "Строк пока нет." : "No rows yet."}</p>}
          <p>{ru ? "Запишите номер и хеш вне сайта, например в заметках телефона. Если хеш этой строки позже изменится или строк станет меньше, журнал правили."
            : "Write the number and the hash down outside the site, for example in a phone note. If this row's hash later changes or there are fewer rows, the journal was edited."}</p>
        </div>
      </Disclosure>
      <section className="rounded-md border border-rule bg-surface p-5" aria-busy={state === "loading" || undefined}>
        <h2 className="type-h3">{ru ? "Строки журнала" : "Journal rows"}</h2>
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
