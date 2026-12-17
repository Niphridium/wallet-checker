"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { MoreMenu } from "@/components/ui/MoreMenu";
import { Button } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { SignInPrompt } from "@/components/ui/EmptyState";
import { Field, Input, Textarea } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { reasonHasControl } from "@/core/codes";
import { POLICY_LABEL, QUALITY_LABELS } from "@/core/evidence/run";
import { ownerFetch, ownerJson } from "@/lib/api/client";
import { downloadBlob } from "@/lib/browser/download";
import { href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import type { RunPlan } from "./interpret";
import type { FlowRecord } from "./model";
import { checkRelease, type ReleaseCheck } from "./validate";
import { RuleSources, VersionTable } from "./views";

type Dialog = "reject" | "offline" | "export" | "archive";
const MESSAGES: Record<string, Record<Lang, string>> = {
  release_checks: { ru: "Сервер не принял проверки: откройте «Проверить».", en: "The server did not accept the checks: press «Check»." },
  list_missing: { ru: "Нет личного списка, который читает схема. Создайте его в «Списках».", en: "A personal list the scheme reads is missing. Create it in «Lists»." },
  conflict: { ru: "Черновик изменили в другой вкладке. Ваши правки на месте: «Сохранить черновик» заменит ими тот текст.",
    en: "The draft changed in another tab. Your edits stay: «Save draft» replaces that text with them." },
  pending: { ru: "Уже есть версия, которая ждёт одобрения.", en: "A version is already awaiting approval." },
  not_requested: { ru: "Версия уже не ждёт одобрения.", en: "The version no longer awaits approval." },
  evidence_mismatch: { ru: "Сумма текста версии не сходится: файл не выдан.", en: "The version's text no longer gives its sum: no file." },
  live: { ru: "Сначала снимите схему с работы.", en: "Take the scheme offline first." },
  report_missing: { ru: "Нет сохранённого отчёта с таким номером.", en: "No saved report with this number." },
  flow_too_large: { ru: "Схема больше 256 КБ.", en: "The scheme is over 256 KB." },
  audit_daily_limit: { ru: "Дневной предел журнала исчерпан. Попробуйте завтра.", en: "The journal's daily limit is used up. Try tomorrow." },
  flow_storage_limit: { ru: "Место для схем и запусков закончилось.", en: "The space for schemes and runs is full." },
};
const failure = (reason: unknown, lang: Lang) => {
  const code = reason instanceof Error ? reason.message : "unavailable";
  return MESSAGES[code]?.[lang] ?? (lang === "ru" ? "Не получилось. Попробуйте ещё раз." : "That did not work. Try again.");
};

/** One scheme (05-app.md): check, release and approve its versions, try it on a report, export, take offline, archive. */
export function FlowPage({ id, lang, url, publicKey }: { id: string; lang: Lang; url: string; publicKey: string }) {
  const ru = lang === "ru";
  const session = useBrowserSession(url, publicKey);
  const title = ru ? "Схема" : "Scheme";
  const back = { href: href("/flows", lang), label: ru ? "Схемы" : "Schemes" };
  if (session === undefined) return <><PageHeader title={title} back={back} /><p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p></>;
  if (!session) return <><PageHeader title={title} back={back} /><SignInPrompt lang={lang} what={title} next={`/flows/${id}`} /></>;
  return <Scheme key={session.user.id} id={id} token={session.access_token} lang={lang} back={back} />;
}

function Scheme({ id, token, lang, back }: { id: string; token: string; lang: Lang; back: { href: string; label: string } }) {
  const ru = lang === "ru";
  const [record, setRecord] = useState<FlowRecord | null>();
  const [draft, setDraft] = useState("");
  const [check, setCheck] = useState<ReleaseCheck & { rev: number }>();
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<{ kind: "info" | "error"; text: string }>();
  const [dialog, setDialog] = useState<Dialog>();
  const [note, setNote] = useState("");
  const [noteChecked, setNoteChecked] = useState(false);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const [trying, setTrying] = useState(false);
  const [report, setReport] = useState("");
  const [tried, setTried] = useState<{ plan: RunPlan; rows: string[] } | { problems: ReleaseCheck["problems"] } | { error: string }>();
  // The editor takes the stored text on opening, after a save and whenever it holds no edits of its own; unsaved edits stay.
  const stored = useRef("");
  const load = useCallback((fresh: boolean) => ownerJson<{ flow: FlowRecord }>(`/api/flows?id=${id}`, token).then(answer => {
    const before = stored.current;
    stored.current = answer.flow.draft;
    setRecord(answer.flow);
    setDraft(current => fresh || current === before ? answer.flow.draft : current);
  }, () => setRecord(null)), [id, token]);
  useEffect(() => { void load(true); }, [load]);
  // Unsaved edits of the draft are not lost by leaving the page unawares.
  const edited = record ? draft !== record.draft : false;
  useEffect(() => {
    if (!edited) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [edited]);

  async function act(name: string, run: () => Promise<string>) {
    setBusy(name);
    setMessage(undefined);
    try {
      setMessage({ kind: "info", text: await run() });
      setDialog(undefined);
      await load(name === "save");
    } catch (reason) {
      setMessage({ kind: "error", text: failure(reason, lang) });
      if (reason instanceof Error && reason.message === "conflict") await load(false);
    } finally {
      setBusy("");
    }
  }
  const post = <T,>(json: Record<string, unknown>) => ownerJson<T>("/api/flows", token, { method: "POST", json: { id, ...json } });

  if (record === undefined) return <><PageHeader title={ru ? "Схема" : "Scheme"} back={back} /><p role="status" className="text-ink-soft">{ru ? "Загружаем схему…" : "Loading the scheme…"}</p></>;
  if (record === null) return <><PageHeader title={ru ? "Схема" : "Scheme"} back={back} /><Notice kind="error">{ru ? "Схема не найдена." : "Scheme not found."}</Notice></>;

  const requested = record.versions.find(version => version.state === "requested");
  const live = record.versions.find(version => version.state === "live");
  const exported = live ?? record.versions.at(-1);
  const checked = check && check.rev === record.rev && !edited ? check : undefined;
  const runCheck = async () => {
    setBusy("check");
    try {
      setCheck({ ...await checkRelease(draft), rev: record.rev });
    } finally {
      setBusy("");
    }
  };
  const openDialog = (next: Dialog) => {
    setNote("");
    setNoteChecked(false);
    setDialog(next);
  };
  // The comment of a refusal and the reason of taking offline: plain text of 1 to 2000 characters, as the server checks it.
  const noteError = !noteChecked ? undefined : !note.trim() ? (ru ? "Напишите текст: он останется в журнале." : "Write the text: it stays in the journal.")
    : reasonHasControl(note) ? (ru ? "Уберите служебные знаки, например табуляцию: можно обычный текст и переносы строк."
      : "Remove control characters such as tabs: plain text and line breaks are fine.") : undefined;
  const confirmNote = (run: () => void) => {
    setNoteChecked(true);
    if (!note.trim() || reasonHasControl(note)) return noteField.current?.focus();
    run();
  };
  const primary = record.archived ? undefined : requested
    ? <Button variant="primary" loading={busy === "approve"} loadingLabel={ru ? "Одобряем…" : "Approving…"} disabled={Boolean(busy)}
      onClick={() => void act("approve", async () => {
        await post({ action: "approve", n: requested.n });
        return ru ? `Версия ${requested.n} работает · одобрено автором.` : `Version ${requested.n} is live · approved by the author.`;
      })}>{ru ? `Одобрить версию ${requested.n}` : `Approve version ${requested.n}`}</Button>
    : checked?.ok
      ? <Button variant="primary" loading={busy === "request"} loadingLabel={ru ? "Выпускаем…" : "Releasing…"} disabled={Boolean(busy)}
        onClick={() => void act("request", async () => {
          const answer = await post<{ n: number }>({ action: "request", rev: record.rev });
          return ru ? `Версия ${answer.n} ждёт одобрения.` : `Version ${answer.n} awaits approval.`;
        })}>{ru ? "Выпустить" : "Release"}</Button>
      : <Button variant="primary" loading={busy === "check"} loadingLabel={ru ? "Проверяем…" : "Checking…"} disabled={Boolean(busy) || edited}
        onClick={() => void runCheck()}>{ru ? "Проверить" : "Check"}</Button>;
  // One main button; the trial run beside it; the rest in «Ещё», the refusal and the archive last.
  const secondary = <>
    <Button disabled={Boolean(busy)} aria-expanded={trying} onClick={() => setTrying(!trying)}>{ru ? "Запустить на отчёте" : "Try on a report"}</Button>
    <MoreMenu label={ru ? "Ещё" : "More"}>
      {exported && <Button variant="quiet" size="sm" disabled={Boolean(busy)} onClick={() => openDialog("export")}>{ru ? "Выгрузить схему…" : "Export the scheme…"}</Button>}
      {live && <Button variant="quiet" size="sm" disabled={Boolean(busy)} onClick={() => openDialog("offline")}>{ru ? "Снять с работы…" : "Take offline…"}</Button>}
      {requested && <Button variant="quiet" size="sm" className="text-danger-text!" disabled={Boolean(busy)}
        onClick={() => openDialog("reject")}>{ru ? `Отклонить версию ${requested.n}…` : `Reject version ${requested.n}…`}</Button>}
      {!record.archived && !live && !requested && <Button variant="quiet" size="sm" className="text-danger-text!" disabled={Boolean(busy)}
        onClick={() => openDialog("archive")}>{ru ? "В архив…" : "Archive…"}</Button>}
    </MoreMenu>
  </>;

  async function tryOnReport(event: FormEvent) {
    event.preventDefault();
    setBusy("test");
    setTried(undefined);
    try {
      setTried(await post({ action: "test", draft, report: report.trim() }));
    } catch (reason) {
      setTried({ error: failure(reason, lang) });
    } finally {
      setBusy("");
    }
  }
  const exportFile = (n: number) => act("export", async () => {
    const response = await ownerFetch(`/api/flows?${new URLSearchParams({ export: "flow", id, n: String(n), lang })}`, token);
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "unavailable");
    downloadBlob(await response.blob(), `flow-${id.slice(0, 8)}-v${n}.json`);
    return ru ? `Файл версии ${n} выгружен; строка журнала хранит его сумму.` : `The file of version ${n} is exported; its journal row keeps its sum.`;
  });

  return <>
    <PageHeader title={record.name} kicker={ru ? "Схема" : "Scheme"} back={back} action={primary} secondary={secondary}
      purpose={record.archived ? (ru ? "Схема в архиве: её версии и запуски сохранены." : "The scheme is archived: its versions and runs are kept.")
        : live ? (ru ? `Работает версия ${live.n} · одобрено автором.` : `Version ${live.n} is live · approved by the author.`)
        : (ru ? "Ни одна версия не работает." : "No version is live.")} />
    <div aria-live="polite" className="[&:not(:empty)]:mb-4">{message && <Notice kind={message.kind}>{message.text}</Notice>}</div>
    <div className="space-y-4">
      {edited && !record.archived && <p className="text-sm text-ink-soft">{ru ? "В черновике есть несохранённые правки: сохраните его, затем нажмите «Проверить»."
        : "The draft has unsaved edits: save it, then press «Check»."}</p>}
      {checked && <Panel title={checked.ok ? (ru ? "Проверки пройдены" : "Checks passed") : (ru ? "Проверки не пройдены" : "Checks failed")}>
        <ul className="space-y-1 text-sm">
          {checked.problems.map((problem, index) => <li key={index} className="text-danger-text">{problem.check} · {problem.code}{problem.at && ` · ${problem.at}`}</li>)}
          {checked.tests.map(test => <li key={test.name}><span aria-hidden>{test.ok ? "✓" : "✗"}</span>
            <span className="sr-only">{test.ok ? (ru ? "пройден:" : "passed:") : (ru ? "не пройден:" : "failed:")}</span> {test.name}
            {test.mismatches.length > 0 && ` · ${test.mismatches.join("; ")}`}</li>)}
        </ul>
      </Panel>}
      {trying && <Panel title={ru ? "Пробный запуск" : "Trial run"}>
        <form className="space-y-3" onSubmit={event => void tryOnReport(event)}>
          <p className="text-sm text-ink-soft">{ru ? "Черновик проходит по сохранённому отчёту; ничего не записывается." : "The draft runs on a saved report; nothing is written."}</p>
          <Field label={ru ? "Номер сохранённого отчёта" : "Saved report number"}>
            <Input mono required name="report" autoComplete="off" spellCheck={false} value={report} onChange={event => setReport(event.target.value)}
              pattern="[0-9a-fA-F-]{36}" placeholder="00000000-0000-4000-8000-000000000000" />
          </Field>
          <Button type="submit" loading={busy === "test"} loadingLabel={ru ? "Запускаем…" : "Running…"} disabled={Boolean(busy)}>{ru ? "Запустить" : "Run"}</Button>
        </form>
        <div aria-live="polite" className="mt-3 text-sm">
          {tried && "plan" in tried && <p>
            {ru ? "Итог" : "Outcome"}: <span className="font-mono">{tried.plan.outcome ?? "—"}</span> · {POLICY_LABEL[lang]} · {QUALITY_LABELS[tried.plan.quality][lang]}
            {tried.rows.length > 0 && ` · ${ru ? "сработали" : "fired"} ${tried.rows.join(", ")}`}</p>}
          {tried && "problems" in tried && <div className="text-danger-text">
            <p>{ru ? "Черновик не прошёл разбор: исправьте его в «JSON схемы» и запустите снова." : "The draft did not parse: fix it under «Scheme JSON» and run again."}</p>
            <ul className="mt-1 list-disc pl-5">{tried.problems.map((problem, index) => <li key={index}>{problem.check} · {problem.code}{problem.at && ` · ${problem.at}`}</li>)}</ul>
          </div>}
          {tried && "error" in tried && <Notice kind="error">{tried.error}</Notice>}
        </div>
      </Panel>}
      <VersionTable versions={record.versions} lang={lang} />
      <Disclosure tone="panel" summary={ru ? "JSON схемы" : "Scheme JSON"}>
        <div className="space-y-3 pb-4">
          <Field label={ru ? "Черновик" : "Draft"} hint={ru ? "Версия не меняется: правка идёт в черновик, а он выпускается следующей версией." : "A version never changes: edits go to the draft, released as the next version."}>
            <Textarea className="min-h-80 w-full font-mono text-xs" name="draft" autoComplete="off" spellCheck={false} value={draft} readOnly={record.archived}
              onChange={event => setDraft(event.target.value)} />
          </Field>
          {!record.archived && <Button disabled={!edited || Boolean(busy)} loading={busy === "save"} loadingLabel={ru ? "Сохраняем…" : "Saving…"}
            onClick={() => void act("save", async () => {
              await post({ action: "save", rev: record.rev, name: record.name, draft });
              return ru ? "Черновик сохранён." : "Draft saved.";
            })}>{ru ? "Сохранить черновик" : "Save draft"}</Button>}
        </div>
      </Disclosure>
      <Disclosure tone="panel" summary={ru ? "Источники правил" : "Rule sources"}>
        <div className="pb-4"><RuleSources text={draft} lang={lang} /></div>
      </Disclosure>
    </div>
    <ConfirmDialog open={dialog === "reject"} title={ru ? `Отклонить версию ${requested?.n ?? ""}` : `Reject version ${requested?.n ?? ""}`}
      confirmLabel={ru ? "Отклонить" : "Reject"} cancelLabel={ru ? "Отмена" : "Cancel"} busy={busy === "reject"}
      onCancel={() => setDialog(undefined)} onConfirm={() => confirmNote(() => requested && void act("reject", async () => {
        await post({ action: "reject", n: requested.n, note });
        return ru ? `Версия ${requested.n} отклонена.` : `Version ${requested.n} rejected.`;
      }))}>
      <Field label={ru ? "Комментарий" : "Comment"} required error={noteError} hint={ru ? "До 2000 знаков. Он останется в журнале." : "Up to 2000 characters. It stays in the journal."}>
        <Textarea ref={noteField} className="w-full" name="note" autoComplete="off" rows={4} value={note} maxLength={2000} onChange={event => setNote(event.target.value)} />
      </Field>
    </ConfirmDialog>
    <ConfirmDialog open={dialog === "offline"} title={ru ? "Снять схему с работы" : "Take the scheme offline"}
      confirmLabel={ru ? "Снять с работы" : "Take offline"} cancelLabel={ru ? "Отмена" : "Cancel"} busy={busy === "offline"}
      onCancel={() => setDialog(undefined)} onConfirm={() => confirmNote(() => void act("offline", async () => {
        await post({ action: "take_offline", reason: note });
        return ru ? "Схема снята с работы; новые запуски не начнутся." : "The scheme is offline; no new run starts.";
      }))}>
      <Field label={ru ? "Причина" : "Reason"} required error={noteError} hint={ru ? "До 2000 знаков. Она останется в журнале." : "Up to 2000 characters. It stays in the journal."}>
        <Textarea ref={noteField} className="w-full" name="reason" autoComplete="off" rows={4} value={note} maxLength={2000} onChange={event => setNote(event.target.value)} />
      </Field>
    </ConfirmDialog>
    <ConfirmDialog open={dialog === "export"} tone="primary" title={ru ? `Выгрузить версию ${exported?.n ?? ""}` : `Export version ${exported?.n ?? ""}`}
      confirmLabel={ru ? "Выгрузить" : "Export"} cancelLabel={ru ? "Отмена" : "Cancel"} busy={busy === "export"}
      onCancel={() => setDialog(undefined)} onConfirm={() => exported && void exportFile(exported.n)}>
      <p className="text-sm">{ru ? "Файл может содержать имена ваших списков и пороги правил. Передавайте его только тем, кому можно их знать."
        : "The file may contain the names of your lists and the thresholds of your rules. Share it only with those who may know them."}</p>
    </ConfirmDialog>
    <ConfirmDialog open={dialog === "archive"} title={ru ? "Убрать схему в архив" : "Archive the scheme"}
      confirmLabel={ru ? "В архив" : "Archive"} cancelLabel={ru ? "Отмена" : "Cancel"} busy={busy === "archive"}
      onCancel={() => setDialog(undefined)} onConfirm={() => void act("archive", async () => {
        await post({ action: "archive" });
        return ru ? "Схема в архиве; версии и запуски сохранены." : "The scheme is archived; versions and runs are kept.";
      })}>
      <p className="text-sm">{ru ? "Версии и запуски остаются; схему нельзя будет выпустить снова." : "Versions and runs stay; the scheme cannot be released again."}</p>
    </ConfirmDialog>
  </>;
}
