"use client";

import Link from "next/link";
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, ChevronRight, Clock, KeyRound, Play, ShieldAlert, ShieldCheck } from "lucide-react";
import { OwnerSession } from "@/components/Account";
import { MonitoringCoverage } from "@/components/MonitoringCoverage";
import { AccountFactors } from "@/components/SecondFactor";
import { SmartCheckField } from "@/components/SmartCheckField";
import { levelTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { Handoff, Skeleton } from "@/components/ui/Skeleton";
import { Tile, TileGrid } from "@/components/ui/Tile";
import { caseHeader, caseOverdue } from "@/core/cases/decision";
import { SIGNAL_KIND_LABELS, SIGNAL_KINDS } from "@/core/signals/model";
import { SpaceLine } from "@/core/space/SpaceLine";
import { spaceWarnings, type Space } from "@/core/space/model";
import { inboxPath } from "@/core/tasks/inbox";
import { taskWallet, type Task, type TaskPage } from "@/core/tasks/model";
import { PriorityBadge, ROW_RULE, TaskHead, taskOrigin, TaskRow, utcDate, utcWhen, type TaskLine } from "@/core/tasks/TaskList";
import { ownerJson } from "@/lib/api/client";
import { chainLabel } from "@/lib/chains/chain";
import type { CaseListItem } from "@/lib/cases/model";
import { getDict, href, plural, type Lang } from "@/lib/i18n";
import type { Chain, RiskLevel, RiskReport } from "@/lib/risk/types";
import type { Tone } from "@/lib/ui/palette";
import { radarComparison, type RadarWallet } from "@/programs/graph/radar/history";
import { walletName } from "@/programs/graph/radar/model";
import type { BatchPage } from "@/programs/market/view";
import { shortAddr } from "@/shared/short-addr";

/**
 * «Сегодня» (layout 17.12, screen «в»): the check field, four tiles that filter «Что требует внимания», the radar, the cases in
 * work and the recent reports; at the bottom the state of the lists and the base (`#status`) and the account with its second
 * factor (`#second-factor`), which the account menu opens. Only numbers the routes give: a missing one is left out.
 */
type SavedSummary = { id: string; address: string; chain: Chain; generated_at: string; report: Pick<RiskReport, "verdict" | "level" | "score"> };
type Overview = { reports: SavedSummary[]; ofac?: { fetched_at: string; last_error: string | null } | null; space?: Space | null };
type Read<T> = T | "error" | undefined;
type Filter = "waiting" | "radar" | "cases" | "market";

/** The radar compares scores over this many days, as its own table does in the middle column. */
const RADAR_DAYS = 7;
/** Rows of «Что требует внимания» before «Все входящие». */
const SHOWN = 6;
/** Notices first (sign-in and space), then the radar, the market and own tasks; newest first inside each. */
const ORDER = { notice: 0, radar: 1, market: 2, task: 3 } as const;
const DAY = 86_400_000;
/** After 7 days without a successful refresh the reports are incomplete (OFAC refresh, README). */
const OFAC_STALE = 7 * DAY;

function useRead<T>(path: string, token: string, attempt: number): Read<T> {
  const [read, setRead] = useState<{ value: T | "error" }>();
  useEffect(() => {
    let live = true;
    ownerJson<T>(path, token).then(value => { if (live) setRead({ value }); }, () => { if (live) setRead({ value: "error" }); });
    return () => { live = false; };
  }, [path, token, attempt]);
  return read?.value;
}
const ready = <T,>(read: Read<T>) => read !== undefined && read !== "error" ? read : undefined;

export function Today({ lang, url, publicKey }: { lang: Lang; url: string; publicKey: string }) {
  const ru = lang === "ru";
  const session = useContext(OwnerSession);
  const token = session?.access_token ?? "";
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<Filter>("waiting");
  const overview = useRead<Overview>("/api/account", token, attempt);
  const tasks = useRead<TaskPage>("/api/tasks?state=open", token, attempt);
  const cases = useRead<{ cases: CaseListItem[] }>("/api/cases", token, attempt);
  const radar = useRead<{ wallets: RadarWallet[] }>("/api/monitoring", token, attempt);
  const market = useRead<BatchPage>("/api/market?batches", token, attempt);
  const reads = [overview, tasks, cases, radar, market];
  const failed = reads.some(read => read === "error");
  const settled = reads.every(read => read !== undefined);

  const open = ready(tasks)?.rows;
  const partial = !!ready(tasks)?.next;
  const wallets = ready(radar)?.wallets.filter(wallet => wallet.active);
  const working = ready(cases)?.cases.filter(item => !item.archived && caseHeader(item).status === "in_work")
    .sort((a, b) => dueOrder(a) - dueOrder(b) || Date.parse(b.updated_at) - Date.parse(a.updated_at));
  const ofOrigin = (origin: keyof typeof ORDER) => open?.filter(task => taskOrigin(task) === origin);
  const situations = ofOrigin("market")?.reduce((sum, task) => sum + task.signal_count, 0);
  const latestFile = ready(market)?.rows[0]?.receivedAt;
  const more = (value: number | undefined) => value === undefined ? "—" : `${value}${partial ? "+" : ""}`;
  const due = working?.filter(item => caseHeader(item).due_at).map(item => caseHeader(item).due_at as string).sort();

  const tiles: { id: Filter; tone: Tone; label: string; value: string; caption?: string; icon: ReactNode }[] = [
    { id: "waiting", tone: "attention", label: ru ? "Ждут вас" : "Waiting for you", icon: <Exclamation />,
      value: open ? String(ready(tasks)?.counts.open ?? open.length) : "—",
      caption: open && plural(ready(tasks)?.counts.open ?? open.length, ru ? ["новая задача", "новые задачи", "новых задач"] : ["new task", "new tasks"], lang) },
    { id: "radar", tone: "attention", label: ru ? "Рост риска" : "Risk rising", icon: <ArrowUpRight aria-hidden />,
      value: more(ofOrigin("radar")?.length),
      caption: open && plural(ofOrigin("radar")?.length ?? 0, ru ? ["адрес на радаре", "адреса на радаре", "адресов на радаре"]
        : ["address on the radar", "addresses on the radar"], lang) },
    { id: "cases", tone: "progress", label: ru ? "Кейсы в работе" : "Cases in work", icon: <Play aria-hidden />,
      value: working ? String(working.length) : "—",
      caption: due && (due.length === 0 ? (ru ? "без сроков" : "no deadlines") : due.length === 1 ? `${ru ? "один со сроком" : "one due"} ${utcDate(due[0], lang, false)}`
        : `${due.length} ${ru ? "со сроком, ближайший" : "with deadlines, next"} ${utcDate(due[0], lang, false)}`) },
    { id: "market", tone: "attention", label: ru ? "Ситуации рынка" : "Market situations", icon: <Clock aria-hidden />,
      value: more(situations),
      caption: situations && latestFile ? `${ru ? "из файла от" : "from the file of"} ${utcDate(latestFile, lang, false)}` : undefined },
  ];

  return <div className="space-y-7 sm:space-y-8">
    <header className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
      <div className="min-w-0">
        <h1 className="type-h1">{ru ? "Сегодня" : "Today"}</h1>
        <p className="type-meta mt-1 text-ink-soft">{todayLine(lang)}</p>
      </div>
      <SmartCheckField lang={lang} variant="header" />
    </header>
    {failed && <Notice kind="error" live action={<Button size="sm" onClick={() => setAttempt(value => value + 1)}>{ru ? "Повторить" : "Retry"}</Button>}>
      {ru ? "Часть сводки не загрузилась. Данные не изменились — повторите загрузку." : "Part of the overview did not load. Nothing changed — try loading again."}
    </Notice>}
    <TileGrid label={ru ? "Фильтр списка «Что требует внимания»" : "Filter of «Needs attention»"}>
      {tiles.map(tile => <Tile key={tile.id} tone={tile.tone} label={tile.label} value={tile.value} caption={tile.caption || undefined} icon={tile.icon}
        selected={filter === tile.id} onSelect={() => setFilter(filter === tile.id ? "waiting" : tile.id)} />)}
    </TileGrid>
    <div className="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:gap-10">
      <Attention filter={filter} lang={lang} tasks={tasks} open={open} partial={partial} working={working} cases={ready(cases)?.cases} wallets={wallets} />
      <div className="grid gap-4 sm:max-lg:grid-cols-2">
        <RadarSide wallets={wallets} failed={radar === "error"} lang={lang} />
        <CasesSide working={working} failed={cases === "error"} lang={lang} />
        <ReportsSide reports={ready(overview)?.reports} failed={overview === "error"} lang={lang} />
      </div>
    </div>
    <Settings overview={ready(overview)} settled={settled} lang={lang} url={url} publicKey={publicKey} />
  </div>;
}

/** «17.12.2026, среда» — the UTC day, as every time on the site. */
function todayLine(lang: Lang) {
  const now = new Date().toISOString();
  return `${utcDate(now, lang)}, ${new Date(now).toLocaleDateString(lang === "ru" ? "ru-RU" : "en-GB", { weekday: "long", timeZone: "UTC" })}`;
}

/** Cases with a deadline first, the nearest first. */
function dueOrder(item: CaseListItem) {
  const due = caseHeader(item).due_at;
  return due ? Date.parse(due) : Number.POSITIVE_INFINITY;
}

function Exclamation() {
  return <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round"><path d="M12 6v8M12 18h.01" /></svg>;
}

/** The list the tiles filter: open tasks of every source or of one, or the cases in work. */
function Attention({ filter, lang, tasks, open, partial, working, cases, wallets }: {
  filter: Filter; lang: Lang; tasks: Read<TaskPage>; open?: Task[]; partial: boolean; working?: CaseListItem[]; cases?: CaseListItem[]; wallets?: RadarWallet[];
}) {
  const ru = lang === "ru";
  const rows = (open ?? []).filter(task => filter === "waiting" || taskOrigin(task) === filter)
    .sort((a, b) => ORDER[taskOrigin(a)] - ORDER[taskOrigin(b)]);
  const footer = filter === "cases" ? { href: "/cases", label: ru ? "Все кейсы" : "All cases" }
    : filter === "radar" ? { href: inboxPath({ source: "radar" }), label: ru ? "Все сигналы радара" : "All radar signals" }
      : filter === "market" ? { href: inboxPath({ source: "market" }), label: ru ? "Все ситуации рынка" : "All market situations" }
        : { href: "/inbox", label: ru ? "Все входящие" : "Whole inbox" };
  const hidden = filter === "cases" ? (working?.length ?? 0) - SHOWN : rows.length - SHOWN;
  const loading = filter === "cases" ? working === undefined : tasks === undefined;
  const empty = filter === "cases" ? <>{ru ? "Кейсов в работе нет." : "No cases in work."}</>
    : filter === "radar" ? <>{ru ? "Новых сигналов радара нет." : "No new radar signals."}</>
      : filter === "market" ? <>{ru ? "Новых ситуаций рынка нет." : "No new market situations."}</>
        : <>{ru ? "Сегодня ничего не ждёт. Проверьте адрес или " : "Nothing is waiting today. Check an address or "}
          <Link className="link" href={href("/radar", lang)}>{ru ? "откройте радар" : "open the radar"}</Link>.</>;
  const count = filter === "cases" ? working?.length : rows.length;
  return <section aria-labelledby="attention" className="@container min-w-0">
    <div className="@2xl:rounded-card @2xl:border @2xl:border-rule @2xl:bg-surface @2xl:px-6 @2xl:pt-4.5 @2xl:pb-2">
      <h2 id="attention" className="type-h2 mb-3">{ru ? "Что требует внимания" : "Needs attention"}</h2>
      <Handoff loading={loading} skeleton={<Skeleton label={ru ? "Загружаем…" : "Loading…"} rows={4} />}>
        {tasks === "error" && filter !== "cases" ? <p className="py-4 text-ink-soft">{ru ? "Задачи не загрузились." : "The tasks did not load."}</p>
          : !count ? <p className="py-4 text-ink-soft">{empty}</p>
            : filter === "cases" ? <>
              <CaseHead lang={lang} />
              <ol className="grid gap-2.5 @2xl:gap-0">{working!.slice(0, SHOWN).map(item => <CaseRow key={item.id} item={item} lang={lang} />)}</ol>
            </> : <>
              <TaskHead lang={lang} />
              <ol className="grid gap-2.5 @2xl:gap-0">{rows.slice(0, SHOWN).map(task => <TaskRow key={task.id} task={task} lang={lang}
                line={lineOf(task, lang, wallets, cases)} />)}</ol>
            </>}
      </Handoff>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 @2xl:border-t @2xl:border-rule">
        <AllLink href={href(footer.href, lang)}>{footer.label}{(hidden > 0 || (partial && filter !== "cases")) && <span className="font-medium text-ink-soft">
          {" · "}{ru ? "ещё" : "more"} {Math.max(hidden, 0)}{partial && filter !== "cases" ? "+" : ""}</span>}</AllLink>
      </div>
    </div>
  </section>;
}

/** What a row of the list says when the page knows more than the task: the radar's name and scores, the case of an own task. */
function lineOf(task: Task, lang: Lang, wallets?: RadarWallet[], cases?: CaseListItem[]): TaskLine | undefined {
  const ru = lang === "ru";
  const wallet = taskWallet(task);
  if (wallet) {
    const watched = wallets?.find(item => item.chain === wallet.chain && item.address === wallet.address);
    const kind = SIGNAL_KINDS.find(value => task.title.startsWith(value + " · "));
    if (!watched || !kind) return undefined;
    const { baseline, latest } = radarComparison(watched, RADAR_DAYS);
    const rise = kind === "wallet.risk_changed" && baseline && latest && latest.score > baseline.score ? `: ${baseline.score} → ${latest.score}` : "";
    return { title: SIGNAL_KIND_LABELS[kind][lang] + rise, subject: <>{watched.label || chainLabel(wallet.chain)} · <span className="font-mono" translate="no">
      {shortAddr(wallet.address)}</span></> };
  }
  const item = task.kind === "todo" && task.case_id ? cases?.find(entry => entry.id === task.case_id) : undefined;
  return item ? { title: task.title, subject: <>{ru ? "кейс «" : "case “"}{item.title}{ru ? "»" : "”"}</> } : undefined;
}

/** The deadline of a case in words: «версия 3 · без срока», «версия 1 · срок 19.12.2026». */
function caseLine(item: CaseListItem, lang: Lang) {
  const ru = lang === "ru";
  const due = caseHeader(item).due_at;
  const late = caseOverdue(caseHeader(item));
  return <>{ru ? "версия" : "version"} {item.current_version} · {due ? <span className={late ? "font-medium text-danger-text" : undefined}>
    {late ? (ru ? "срок прошёл" : "overdue since") : (ru ? "срок" : "due")} <span className="font-mono">{utcDate(due, lang)}</span></span>
    : (ru ? "без срока" : "no deadline")}</>;
}

const CASE_COLUMNS = "@2xl:grid-cols-[minmax(0,1fr)_7.25rem_6.75rem_5.5rem]";
function CaseHead({ lang }: { lang: Lang }) {
  const ru = lang === "ru";
  return <div aria-hidden className={`hidden gap-x-4 border-b border-rule pb-2.5 @2xl:grid ${CASE_COLUMNS}`}>
    {[ru ? "Кейс" : "Case", ru ? "Изменён (UTC)" : "Changed (UTC)", ru ? "Важность" : "Priority"].map(label => <span key={label} className="type-caption text-ink-mute">{label}</span>)}
  </div>;
}
function CaseRow({ item, lang }: { item: CaseListItem; lang: Lang }) {
  const ru = lang === "ru";
  return <li className={`group relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-card border border-rule bg-surface p-4
    @2xl:-mx-3 @2xl:gap-x-4 @2xl:rounded-md @2xl:border-0 @2xl:px-3 @2xl:py-3.5 @2xl:shadow-none ${ROW_RULE} ${CASE_COLUMNS}`}>
    <div className="col-span-2 row-start-2 min-w-0 @2xl:col-span-1 @2xl:row-start-1">
      <Link href={href(`/cases/${item.id}`, lang)} className="type-h3 wrap-anywhere after:absolute after:inset-0 after:rounded-card group-hover:underline @2xl:after:rounded-md">{item.title}</Link>
      <p className="type-small mt-0.5 text-ink-soft">{caseLine(item, lang)}</p>
    </div>
    <span className="type-meta col-start-1 row-start-1 text-ink-soft @2xl:col-start-2 @2xl:text-ink">{utcWhen(item.updated_at, lang)}</span>
    <span className="col-start-2 row-start-1 flex justify-self-end @2xl:col-start-3 @2xl:justify-self-start"><PriorityBadge priority={caseHeader(item).priority} lang={lang} /></span>
    <span aria-hidden className="hidden items-center justify-self-end gap-0.5 text-sm font-medium @2xl:col-start-4 @2xl:inline-flex">{ru ? "Открыть" : "Open"}<ChevronRight className="size-4" /></span>
  </li>;
}

function AllLink({ href: target, children }: { href: string; children: ReactNode }) {
  return <Link href={target} className="inline-flex tap items-center gap-1.5 text-sm font-medium text-ink hover:underline">{children}<ArrowRight aria-hidden className="size-4 shrink-0" /></Link>;
}

/** A card of the right column: title, rows, and the way to the whole list. */
function Side({ id, title, aside, footer, children }: { id: string; title: string; aside?: ReactNode; footer: ReactNode; children: ReactNode }) {
  return <section aria-labelledby={id} className="min-w-0 rounded-card border border-rule bg-surface px-5 pt-4 pb-1">
    <div className="flex items-baseline justify-between gap-3"><h2 id={id} className="type-h2">{title}</h2>{aside}</div>
    <div className="mt-1">{children}</div>
    <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-rule">{footer}</div>
  </section>;
}
const sideRow = "relative flex min-h-12 items-center justify-between gap-3 border-b border-rule py-1.5 last:border-b-0";

function RadarSide({ wallets, failed, lang }: { wallets?: RadarWallet[]; failed: boolean; lang: Lang }) {
  const ru = lang === "ru";
  const rows = wallets?.map(wallet => ({ wallet, ...radarComparison(wallet, RADAR_DAYS) }))
    .sort((a, b) => (b.delta ?? -1) - (a.delta ?? -1) || (b.latest?.score ?? b.wallet.score ?? -1) - (a.latest?.score ?? a.wallet.score ?? -1));
  const checked = wallets?.map(wallet => wallet.last_checked_at).filter((at): at is string => !!at).sort().at(-1);
  return <Side id="today-radar" title={ru ? "Радар" : "Radar"} aside={<span className="type-meta text-ink-soft">{ru ? `за ${RADAR_DAYS} дней` : `${RADAR_DAYS} days`}</span>}
    footer={<>{checked && <span className="type-small text-ink-soft">{checkedText(checked, lang)}</span>}
      <AllLink href={href("/radar", lang)}>{ru ? "Все адреса" : "All addresses"}</AllLink></>}>
    {failed ? <p className="py-3 text-sm text-ink-soft">{ru ? "Радар не загрузился." : "The radar did not load."}</p>
      : !rows ? <p className="py-3 text-sm text-ink-soft">{ru ? "Загружаем…" : "Loading…"}</p>
        : !rows.length ? <p className="py-3 text-sm text-ink-soft">{ru ? "На радаре пока нет адресов." : "No addresses on the radar yet."}</p>
          : <ul>{rows.slice(0, 4).map(({ wallet, latest, delta }, index) => <li key={wallet.id} className={`${sideRow} ${index === 3 ? "max-sm:hidden" : ""}`}>
            <Link href={href(`/radar?wallet=${wallet.id}`, lang)} className="min-w-0 truncate text-sm font-medium after:absolute after:inset-0 hover:underline">{walletName(wallet)}</Link>
            <span className="flex shrink-0 items-center gap-3">
              <ScoreLabel score={latest?.score ?? wallet.score} level={wallet.level} lang={lang} />
              <Change delta={delta} lang={lang} />
            </span>
          </li>)}</ul>}
  </Side>;
}

/** «↗ +52» yellow (a rise needs attention), «↘ −8» grey, «без изменений»; nothing when there is no score to compare with. */
function Change({ delta, lang }: { delta?: number; lang: Lang }) {
  const ru = lang === "ru";
  if (delta === undefined) return null;
  if (delta === 0) return <span className="type-small min-w-25 text-right text-ink-soft">{ru ? "без изменений" : "no change"}</span>;
  return <span className={`inline-flex min-w-25 items-center justify-end gap-0.5 text-sm font-semibold tabular-nums ${delta > 0 ? "text-warn-text" : "text-ink-soft"}`}>
    {delta > 0 ? <ArrowUpRight aria-hidden className="size-4" /> : <ArrowDownRight aria-hidden className="size-4" />}
    {delta > 0 ? `+${delta}` : `−${-delta}`}<span className="sr-only">{ru ? ` балла за ${RADAR_DAYS} дней` : ` points in ${RADAR_DAYS} days`}</span>
  </span>;
}

/** «Проверено сегодня в 09:12»: the last full check of the radar. */
function checkedText(at: string, lang: Lang) {
  const ru = lang === "ru";
  const when = utcWhen(at, lang);
  const recent = /^(\S+) (\d\d:\d\d)$/.exec(when);
  return `${ru ? "Проверено" : "Checked"} ${recent ? `${recent[1]} ${ru ? "в" : "at"} ${recent[2]}` : when}`;
}

const BARS: Record<RiskLevel | "unknown", number> = { low: 1, medium: 2, high: 3, unknown: 0 };
/** The score as a label: the three bars of its level and the number; a reader hears the level too. */
function ScoreLabel({ score, level, lang }: { score: number | null | undefined; level: RiskLevel | null | undefined; lang: Lang }) {
  const d = getDict(lang);
  const known = typeof score === "number" && level ? level : "unknown";
  const bars = BARS[known];
  const tone = levelTone(known);
  return <span className={`type-pill inline-flex h-6 shrink-0 items-center gap-1.5 rounded-sm px-2 tabular-nums ${tone}`}>
    <span aria-hidden className="flex h-2.75 items-end gap-0.5">{["h-1.25", "h-2", "h-2.75"].map((height, index) =>
      <span key={height} className={`w-0.75 rounded-[1px] bg-current ${height}${index < bars ? "" : " opacity-30"}`} />)}</span>
    {known === "unknown" ? "—" : score}
    <span className="sr-only"> — {known === "unknown" ? d.report.tabVerdict.insufficient.toLowerCase() : d.level[known].toLowerCase()}</span>
  </span>;
}

function CasesSide({ working, failed, lang }: { working?: CaseListItem[]; failed: boolean; lang: Lang }) {
  const ru = lang === "ru";
  return <Side id="today-cases" title={ru ? "Кейсы в работе" : "Cases in work"} footer={<AllLink href={href("/cases", lang)}>{ru ? "Все кейсы" : "All cases"}</AllLink>}>
    {failed ? <p className="py-3 text-sm text-ink-soft">{ru ? "Кейсы не загрузились." : "The cases did not load."}</p>
      : !working ? <p className="py-3 text-sm text-ink-soft">{ru ? "Загружаем…" : "Loading…"}</p>
        : !working.length ? <p className="py-3 text-sm text-ink-soft">{ru ? "Кейсов в работе нет." : "No cases in work."}</p>
          : <ul>{working.slice(0, 3).map(item => <li key={item.id} className={sideRow}>
            <span className="grid min-w-0 gap-0.5">
              <Link href={href(`/cases/${item.id}`, lang)} className="text-sm font-medium wrap-anywhere after:absolute after:inset-0 hover:underline">{item.title}</Link>
              <span className="type-small text-ink-soft">{caseLine(item, lang)}</span>
            </span>
          </li>)}</ul>}
  </Side>;
}

function ReportsSide({ reports, failed, lang }: { reports?: SavedSummary[]; failed: boolean; lang: Lang }) {
  const ru = lang === "ru";
  return <Side id="today-reports" title={ru ? "Недавние отчёты" : "Recent reports"} footer={<AllLink href={href("/risk-reports", lang)}>{ru ? "Все отчёты" : "All reports"}</AllLink>}>
    {failed ? <p className="py-3 text-sm text-ink-soft">{ru ? "Отчёты не загрузились." : "The reports did not load."}</p>
      : !reports ? <p className="py-3 text-sm text-ink-soft">{ru ? "Загружаем…" : "Loading…"}</p>
        : !reports.length ? <p className="py-3 text-sm text-ink-soft">{ru ? "Отчётов пока нет. Проверьте адрес и сохраните отчёт." : "No reports yet. Check an address and save the report."}</p>
          : <ul>{reports.slice(0, 3).map(saved => <li key={saved.id} className={sideRow}>
            <Link href={`${href("/account", lang)}?report=${encodeURIComponent(saved.id)}#saved-report`} translate="no"
              className="font-mono text-sm underline decoration-line-strong underline-offset-4 after:absolute after:inset-0 hover:decoration-ink">{shortAddr(saved.address)}</Link>
            <span className="flex shrink-0 items-center gap-3">
              <ScoreLabel score={saved.report.verdict === "insufficient" ? null : saved.report.score} level={saved.report.level} lang={lang} />
              <span className="type-meta text-ink-soft">{utcDate(saved.generated_at, lang, false)}</span>
            </span>
          </li>)}</ul>}
  </Side>;
}

/**
 * The two closed rows at the bottom: the state of the sanctions list and the base (`#status`), and the account with its
 * second factor (`#second-factor`). The account menu links here: such a link opens its row and scrolls to it.
 */
function Settings({ overview, settled, lang, url, publicKey }: { overview?: Overview; settled: boolean; lang: Lang; url: string; publicKey: string }) {
  const ru = lang === "ru";
  const status = useRef<HTMLDetailsElement>(null);
  const account = useRef<HTMLDetailsElement>(null);
  const reveal = useCallback((hash: string) => {
    const row = hash === "#status" ? status.current : hash === "#second-factor" || hash === "#account" ? account.current : null;
    if (!row) return;
    row.open = true;
    requestAnimationFrame(() => row.scrollIntoView({ block: "start" }));
  }, []);
  useEffect(() => {
    // A link of the account menu to this page changes only the hash; open the row before the page scrolls to it.
    const click = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement)) return;
      const target = new URL(link.href, window.location.href);
      if (target.pathname === window.location.pathname && target.search === window.location.search) reveal(target.hash);
    };
    const changed = () => reveal(window.location.hash);
    document.addEventListener("click", click, true);
    window.addEventListener("hashchange", changed);
    return () => { document.removeEventListener("click", click, true); window.removeEventListener("hashchange", changed); };
  }, [reveal]);
  // Opened from another page: wait until the lists above have loaded, so the row stays where the page scrolled.
  useEffect(() => { if (settled) reveal(window.location.hash); }, [settled, reveal]);

  const ofac = overview?.ofac;
  const warnings = overview?.space ? spaceWarnings(overview.space.parts, Date.parse(overview.space.measuredAt)) : [];
  const stale = ofac && Date.parse(ofac.fetched_at) < Date.parse(new Date().toISOString()) - OFAC_STALE;
  const problem = !!ofac?.last_error || !!stale || warnings.length > 0;
  const state = !ofac ? (ru ? "Состояние списков и базы" : "Lists and database state")
    : <>{ru ? "Санкционный список обновлён" : "Sanctions list refreshed"} <span className="font-mono">{utcDate(ofac.fetched_at, lang)}</span>
      {" · "}{ofac.last_error ? (ru ? "последнее обновление не удалось" : "the last refresh failed")
        : stale ? (ru ? "давно не обновлялся" : "not refreshed for a week")
          : warnings.length ? (ru ? "место в базе заканчивается" : "database space is running out") : (ru ? "всё в порядке" : "all is well")}</>;
  return <div className="space-y-3">
    <details id="status" ref={status} className="group scroll-mt-24" open={problem || undefined}>
      <Summary icon={problem ? <ShieldAlert aria-hidden className="size-5 text-warn-text" /> : <ShieldCheck aria-hidden className="size-5" />}>{state}</Summary>
      <div className="mt-3 space-y-3">
        {ofac && <div className="rounded-md border border-rule bg-surface px-4 py-3 sm:px-5">
          <p className="text-sm">{ru ? "Последнее успешное обновление OFAC" : "Last successful OFAC refresh"} · <span className="font-mono">{utcWhen(ofac.fetched_at, lang)}</span>&nbsp;UTC</p>
          {ofac.last_error && <div className="mt-3"><Notice kind="warn">{ru ? "При последнем обновлении произошла ошибка. Используется предыдущий список." : "The last refresh failed. The previous list is still in use."}</Notice></div>}
          {stale && !ofac.last_error && <div className="mt-3"><Notice kind="warn">{ru ? "Список не обновлялся больше 7 дней: новые отчёты будут неполными." : "The list has not been refreshed for over 7 days: new reports are incomplete."}</Notice></div>}
          <div className="mt-3"><MonitoringCoverage lang={lang} /></div>
        </div>}
        {overview?.space && <SpaceLine space={overview.space} lang={lang} />}
      </div>
    </details>
    <details id="account" ref={account} className="group scroll-mt-24">
      <Summary icon={<KeyRound aria-hidden className="size-5" />}>{ru ? "Учётная запись · второй фактор и аутентификаторы" : "Account · second factor and authenticators"}</Summary>
      <div className="mt-3"><AccountFactors url={url} publicKey={publicKey} lang={lang} /></div>
    </details>
  </div>;
}

function Summary({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-card border border-rule bg-surface/60 px-5 py-2.5 text-sm font-medium transition-colors duration-150 hover:bg-surface sm:min-h-13 [&::-webkit-details-marker]:hidden">
    <span className="flex shrink-0">{icon}</span>
    <span className="min-w-0 flex-1">{children}</span>
    <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-soft transition-transform duration-150 group-open:rotate-90" />
  </summary>;
}
