"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState, SignInPrompt } from "@/components/ui/EmptyState";
import { Field, Select } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { AddressText } from "@/components/ui/AddressText";
import { WorkspaceTabs } from "@/components/WorkspacePage";
import { APPROVAL_LABEL } from "@/core/codes";
import { POLICY_LABEL } from "@/core/evidence/run";
import { utcMinute } from "@/core/tasks/TaskList";
import { ownerJson } from "@/lib/api/client";
import { href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import type { FlowListItem, RunListItem } from "@/programs/relay/flows/model";
import { PillCell, RunQuality, TableCard } from "@/programs/relay/flows/views";
import { relayNav } from "@/programs/relay/nav";
import { navItem } from "@/shared/nav";

const SCHEMES = navItem(relayNav, "flows");
const REFUSALS: Record<string, Record<Lang, string>> = {
  not_live: { ru: "Схема больше не работает.", en: "The scheme is no longer live." },
  report_missing: { ru: "Нет сохранённого отчёта с таким номером.", en: "No saved report with this number." },
  flow_daily_limit: { ru: "Сегодня запусков больше нет: предел 300 в сутки.", en: "No more runs today: the limit is 300 a day." },
  evidence_mismatch: { ru: "Сумма текста версии не сходится: запуск не начат.", en: "The version's text no longer gives its sum: no run." },
  flow_storage_limit: { ru: "Место для схем и запусков закончилось.", en: "The space for schemes and runs is full." },
  audit_daily_limit: { ru: "Дневной предел журнала исчерпан. Попробуйте завтра.", en: "The journal's daily limit is used up. Try tomorrow." },
};

/** «Запуски»: the owner's runs, newest first; with `report`, the start of a live scheme on that saved report. */
export function RunsPage({ lang, url, publicKey, report }: { lang: Lang; url: string; publicKey: string; report?: string }) {
  const ru = lang === "ru";
  const session = useBrowserSession(url, publicKey);
  const title = ru ? "Запуски" : "Runs";
  const tabs = <WorkspaceTabs lang={lang} item={SCHEMES} current="runs" />;
  if (session === undefined) return <><PageHeader title={title} tabs={tabs} /><p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p></>;
  if (!session) return <><PageHeader title={title} tabs={tabs} /><SignInPrompt lang={lang} what={title} next="/runs" /></>;
  return <Runs key={session.user.id} token={session.access_token} lang={lang} tabs={tabs} report={report} />;
}

function Runs({ token, lang, tabs, report }: { token: string; lang: Lang; tabs: ReactNode; report?: string }) {
  const ru = lang === "ru";
  const [runs, setRuns] = useState<RunListItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    ownerJson<{ runs: RunListItem[] }>("/api/runs", token).then(answer => { if (live) setRuns(answer.runs); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [token]);
  return <>
    <PageHeader title={ru ? "Запуски" : "Runs"} tabs={tabs}
      purpose={ru ? "Итог — ваша политика, а не оценка сервиса." : "An outcome is your policy, not the service's rating."} />
    <div className="space-y-6">
      {report && <StartRun token={token} lang={lang} report={report} />}
      {failed ? <Notice kind="error">{ru ? "Не удалось загрузить запуски. Обновите страницу." : "Could not load the runs. Reload the page."}</Notice>
        : runs === null ? <p role="status" className="text-ink-soft">{ru ? "Загружаем запуски…" : "Loading runs…"}</p>
        : <TableCard><DataTable caption={ru ? "Запуски" : "Runs"} rows={runs} rowKey={run => run.run}
          empty={<EmptyState title={ru ? "Запусков пока нет" : "No runs yet"}
            text={ru ? "Откройте сохранённый отчёт и нажмите «Запустить политику»." : "Open a saved report and press «Run a policy»."} />}
          columns={[
            { key: "when", header: ru ? "Когда (UTC)" : "When (UTC)", primary: true, render: run =>
              <Link className="link inline-flex min-h-11 items-center font-mono whitespace-nowrap sm:-my-3" href={href(`/runs/${run.run}`, lang)}>
                {utcMinute(run.createdAt, lang)}</Link> },
            { key: "flow", header: ru ? "Схема" : "Scheme", render: run => <span className="wrap-anywhere">{run.flowName} · {ru ? "версия" : "version"} {run.n}</span> },
            { key: "outcome", header: ru ? "Итог" : "Outcome", render: run => <>
              <span className="mr-2 font-mono font-semibold">{run.outcome ?? "—"}</span>
              {run.quality === "partial" && <PillCell><RunQuality quality={run.quality} lang={lang} /></PillCell>}
            </> },
            { key: "subject", header: ru ? "Адрес" : "Address", render: run => <Subject subject={run.subject} lang={lang} /> },
          ]} /></TableCard>}
    </div>
  </>;
}

/** The subject of a run, `wallet:<tron|btc>:<address>`, as lists print it: «TRON · TQNSHm…h2Nq»; anything else as it is. */
function Subject({ subject, lang }: { subject: string | null; lang: Lang }) {
  const wallet = /^wallet:(tron|btc):(.+)$/.exec(subject ?? "");
  if (!wallet) return <span className="break-all font-mono">{subject ?? "—"}</span>;
  return <span className="inline-flex flex-wrap gap-x-1.5"><span>{wallet[1] === "btc" ? "Bitcoin" : "TRON"} ·</span>
    <AddressText value={wallet[2]} display="short" lang={lang} /></span>;
}

/** «Запустить политику» on one saved report: a live scheme is chosen; one key per choice, so a second press returns the first run. */
function StartRun({ token, lang, report }: { token: string; lang: Lang; report: string }) {
  const ru = lang === "ru";
  const router = useRouter();
  const [flows, setFlows] = useState<FlowListItem[] | null>(null);
  const [flow, setFlow] = useState("");
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    ownerJson<{ flows: FlowListItem[] }>("/api/flows", token).then(answer => {
      if (!live) return;
      const working = answer.flows.filter(item => item.live && !item.archived);
      setFlows(working);
      setFlow(working[0]?.id ?? "");
    }, () => { if (live) setFlows([]); });
    return () => { live = false; };
  }, [token]);
  async function start(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const started = await ownerJson<{ run: string }>("/api/runs", token, { method: "POST", json: { action: "start", flow, report, key } });
      router.push(href(`/runs/${started.run}`, lang));
    } catch (reason) {
      const code = reason instanceof Error ? reason.message : "";
      setError(REFUSALS[code]?.[lang] ?? (ru ? "Запуск не начат. Попробуйте ещё раз." : "The run did not start. Try again."));
      setBusy(false);
    }
  }
  return <Panel title={ru ? "Запустить политику" : "Run a policy"}>
    <form className="space-y-3" onSubmit={event => void start(event)}>
      <p className="text-sm text-ink-soft">{ru ? "Отчёт" : "Report"} <span className="break-all font-mono">{report}</span> · {ru ? "итог — " : "the outcome is "}{POLICY_LABEL[lang]}</p>
      {flows === null ? <p role="status" className="text-sm text-ink-soft">{ru ? "Загружаем схемы…" : "Loading schemes…"}</p>
        : flows.length === 0 ? <p className="text-sm">{ru ? "Ни одна схема не работает. " : "No scheme is live. "}
          <Link className="link" href={href("/flows", lang)}>{ru ? "Открыть «Схемы»" : "Open «Schemes»"}</Link></p>
        : <>
          <Field label={ru ? "Схема" : "Scheme"}>
            <Select className="w-full" name="flow" value={flow} onChange={event => { setFlow(event.target.value); setKey(crypto.randomUUID()); }}>
              {flows.map(item => <option key={item.id} value={item.id}>{item.name} · {ru ? "версия" : "version"} {item.live!.n} · {APPROVAL_LABEL[lang]}</option>)}
            </Select>
          </Field>
          <Button type="submit" variant="primary" loading={busy} loadingLabel={ru ? "Запускаем…" : "Starting…"} disabled={!flow}>{ru ? "Запустить" : "Start"}</Button>
        </>}
      <div aria-live="polite">{error && <Notice kind="error">{error}</Notice>}</div>
    </form>
  </Panel>;
}
