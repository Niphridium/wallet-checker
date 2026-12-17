"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { SignInPrompt } from "@/components/ui/EmptyState";
import { Field, Select } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { ownerJson } from "@/lib/api/client";
import type { CaseListItem } from "@/lib/cases/model";
import { href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import type { RunView } from "@/programs/relay/flows/model";
import { RunEntries, RunSteps, RunSummary, RunSums } from "@/programs/relay/flows/views";

const REFUSALS: Record<string, Record<Lang, string>> = {
  evidence_mismatch: { ru: "Суммы запуска не сходятся: в кейс он не добавлен.", en: "The run's sums do not match: it was not added." },
  case_limit: { ru: "В кейсе уже 20 запусков.", en: "The case already holds 20 runs." },
  case_locked: { ru: "Кейс закрыт или в архиве.", en: "The case is closed or archived." },
  case_size: { ru: "Кейс слишком большой.", en: "The case is too large." },
  audit_daily_limit: { ru: "Дневной предел журнала исчерпан. Попробуйте завтра.", en: "The journal's daily limit is used up. Try tomorrow." },
};

/** One run (05-app.md): its outcome as the owner's policy, its steps, sums and the list entries it named; «Добавить в кейс». */
export function RunPage({ id, lang, url, publicKey }: { id: string; lang: Lang; url: string; publicKey: string }) {
  const ru = lang === "ru";
  const session = useBrowserSession(url, publicKey);
  const title = ru ? "Запуск" : "Run";
  const back = { href: href("/runs", lang), label: ru ? "Запуски" : "Runs" };
  if (session === undefined) return <><PageHeader title={title} back={back} /><p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p></>;
  if (!session) return <><PageHeader title={title} back={back} /><SignInPrompt lang={lang} what={title} next={`/runs/${id}`} /></>;
  return <Run key={session.user.id} id={id} token={session.access_token} lang={lang} back={back} />;
}

function Run({ id, token, lang, back }: { id: string; token: string; lang: Lang; back: { href: string; label: string } }) {
  const ru = lang === "ru";
  const [view, setView] = useState<RunView | null>();
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    let live = true;
    ownerJson<{ run: RunView }>(`/api/runs?id=${id}`, token).then(answer => { if (live) setView(answer.run); }, () => { if (live) setView(null); });
    return () => { live = false; };
  }, [id, token]);
  const title = ru ? "Запуск" : "Run";
  if (view === undefined) return <><PageHeader title={title} back={back} /><p role="status" className="text-ink-soft">{ru ? "Загружаем запуск…" : "Loading the run…"}</p></>;
  if (view === null) return <><PageHeader title={title} back={back} /><Notice kind="error">{ru ? "Запуск не найден." : "Run not found."}</Notice></>;
  const body = view.segments[0]?.body ?? null;
  return <>
    <PageHeader title={`${view.flow.name} · ${ru ? "версия" : "version"} ${view.flow.n}`} kicker={title} back={back}
      action={<Button variant="primary" aria-expanded={adding} disabled={!view.intact} onClick={() => setAdding(!adding)}>{ru ? "Добавить в кейс" : "Add to a case"}</Button>} />
    <div className="space-y-4">
      {!view.intact && <Notice kind="error" title={ru ? "Суммы не сходятся" : "The sums do not match"}>
        {ru ? "Текст запуска или его версии изменился после записи. Запуск нельзя добавить в кейс." : "The run's text or its version changed after it was written. It cannot be added to a case."}</Notice>}
      {adding && <AddToCase token={token} lang={lang} run={view.run} />}
      <Panel title={ru ? "Сводка" : "Summary"}><RunSummary view={view} lang={lang} /></Panel>
      {view.entries.length > 0 && <Panel title={ru ? "Записи личных списков на сегодня" : "Personal list entries as of today"}>
        <RunEntries view={view} lang={lang} /></Panel>}
      {body && <Disclosure tone="panel" summary={ru ? "Шаги и входы" : "Steps and inputs"}>
        <div className="pb-4"><RunSteps body={body} version={view.flow.body} lang={lang} /></div>
      </Disclosure>}
      <Disclosure tone="panel" summary={ru ? "Версия и суммы" : "Version and sums"}>
        <div className="pb-4"><RunSums view={view} lang={lang} /></div>
      </Disclosure>
    </div>
  </>;
}

/** The run joins an open case as evidence of its next version (POST /api/cases/[id]/report, kind run). */
function AddToCase({ token, lang, run }: { token: string; lang: Lang; run: string }) {
  const ru = lang === "ru";
  const [cases, setCases] = useState<CaseListItem[] | null>(null);
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ kind: "info" | "error"; text: string; id?: string }>();
  useEffect(() => {
    let live = true;
    ownerJson<{ cases: CaseListItem[] }>("/api/cases", token).then(answer => {
      if (!live) return;
      const open = answer.cases.filter(item => !item.closed && !item.archived);
      setCases(open);
      setChosen(open[0]?.id ?? "");
    }, () => { if (live) setCases([]); });
    return () => { live = false; };
  }, [token]);
  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setResult(undefined);
    try {
      const saved = await ownerJson<{ id: string; version: number }>(`/api/cases/${chosen}/report`, token, { method: "POST", json: { kind: "run", id: run } });
      setResult({ kind: "info", text: ru ? `Запуск добавлен в версию ${saved.version} кейса.` : `The run is in version ${saved.version} of the case.`, id: saved.id });
    } catch (reason) {
      const code = reason instanceof Error ? reason.message : "";
      setResult({ kind: "error", text: REFUSALS[code]?.[lang] ?? (ru ? "Не получилось. Попробуйте ещё раз." : "That did not work. Try again.") });
    } finally {
      setBusy(false);
    }
  }
  return <Panel title={ru ? "Добавить в кейс" : "Add to a case"}>
    <form className="space-y-3" onSubmit={event => void add(event)}>
      {cases === null ? <p role="status" className="text-sm text-ink-soft">{ru ? "Загружаем кейсы…" : "Loading cases…"}</p>
        : cases.length === 0 ? <p className="text-sm">{ru ? "Открытых кейсов нет. " : "No open cases. "}
          <Link className="link" href={href("/cases", lang)}>{ru ? "Открыть «Кейсы»" : "Open «Cases»"}</Link></p>
        : <>
          <Field label={ru ? "Кейс" : "Case"}>
            <Select className="w-full" name="case" value={chosen} onChange={event => setChosen(event.target.value)}>
              {cases.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
            </Select>
          </Field>
          <Button type="submit" loading={busy} loadingLabel={ru ? "Добавляем…" : "Adding…"} disabled={!chosen}>{ru ? "Добавить" : "Add"}</Button>
        </>}
      <div aria-live="polite">{result && <Notice kind={result.kind}>{result.text}{result.id && <> · <Link className="link" href={href(`/cases/${result.id}`, lang)}>{ru ? "Открыть кейс" : "Open the case"}</Link></>}</Notice>}</div>
    </form>
  </Panel>;
}
