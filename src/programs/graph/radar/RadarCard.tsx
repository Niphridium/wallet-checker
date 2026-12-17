"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Pause, X } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { MonitoringCoverage } from "@/components/MonitoringCoverage";
import { MoreMenu } from "@/components/ui/MoreMenu";
import { AddressText } from "@/components/ui/AddressText";
import { Badge, RiskBadge, SeverityBadge } from "@/components/ui/Badge";
import { Button, ButtonLink, buttonClass } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { Field, Input } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { taskPath } from "@/core/tasks/model";
import { ownerFetch } from "@/lib/api/client";
import { reportSourceQuery } from "@/lib/cases/report-source";
import { chainLabel } from "@/lib/chains/chain";
import { fmtDate, fmtDateTime, fmtUsdt, getDict, href, type Lang } from "@/lib/i18n";
import { flagText } from "@/lib/i18n/report";
import { fundSourcePath } from "@/lib/reports/fund-source-location";
import type { Chain, RiskFlag, Severity } from "@/lib/risk/types";
import { failureText } from "./failure";
import { hasRadarScore, radarEnd, radarTrend, type HistoryEntry, type RadarCard as CardData, type RadarPoint } from "./history";
import { monitorActionError, walletName, type MonitoredWallet } from "./model";
import { RISE_POINTS, type RiseReason } from "./rise";
import { monitorWindow } from "./schedule";

/**
 * Радар → инспектор адреса (раскладка 17.12, «Радар»): справа от списка, на телефоне — лист снизу. First «почему вырос» — the
 * newest check of the last 30 days whose risk stood above the report before it — then the score over 30 days, the factors of
 * the score, the checks, the counterparties of the latest report and every check in a Disclosure. «Пауза», «Подпись» and
 * «Снять с радара» are in its «Ещё». Everything comes from the owner's saved radar reports.
 */
type Said = { kind: "info" | "error"; text: string };
type Done = (result: Said & { removed?: boolean }) => void;
const DAY = 86_400_000;
const COUNTERPARTY_CAP = 12;
/** The score ranges of the levels, as the public report names them. */
const LEVELS = { low: "0–34", medium: "35–69", high: "70–100" } as const;
/** The factors in the order of their severity; a factor's share of the score is never shown as a number. */
const GRAVITY: Record<Severity, number> = { high: 3, medium: 2, low: 1, info: 0 };
const utcHour = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });
const reportPath = (id: string, lang: Lang) => `${href("/account", lang)}?report=${id}#saved-report`;

export function RadarInspector({ id, token, lang, closeHref, changed }: {
  id: string; token: string; lang: Lang;
  /** The radar without this address: the close icon, Esc and the sheet's backdrop lead there. */
  closeHref: string;
  /** The address changed (label, pause, check, removal): the list reloads. */
  changed: () => void;
}) {
  const ru = lang === "ru";
  const router = useRouter();
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [card, setCard] = useState<CardData | null>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [said, setSaid] = useState<Said>();

  useEffect(() => {
    const controller = new AbortController();
    ownerFetch(`/api/monitoring?${new URLSearchParams({ wallet: id })}`, token, { signal: controller.signal })
      .then(async response => {
        if (!response.ok && response.status !== 404) throw new Error();
        const next = response.ok ? await response.json() as CardData : null;
        if (!controller.signal.aborted) { setCard(next); setFailed(false); }
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [id, token, revision]);

  // The inspector opens with its heading focused, so a reader of the screen hears which address opened.
  useEffect(() => heading.current?.focus({ preventScroll: true }), [id]);
  // Esc closes it, unless an open menu or dialog takes the key first.
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      router.push(closeHref, { scroll: false });
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [closeHref, router]);

  const wallet = card?.wallet;
  const done: Done = result => {
    changed();
    if (result.removed) router.push(closeHref, { scroll: false });
    else { setSaid(result); setRevision(value => value + 1); }
  };
  const retry = <Button size="sm" onClick={() => { setFailed(false); setRevision(value => value + 1); }}>{ru ? "Повторить" : "Retry"}</Button>;
  return <section aria-labelledby={titleId} className="space-y-5">
    <header className="flex items-start justify-between gap-3">
      <div className="min-w-0 pt-1">
        <p className="type-kicker">{ru ? "Радар" : "Radar"}{wallet && ` · ${chainLabel(wallet.chain)}`}</p>
        <h2 ref={heading} id={titleId} tabIndex={-1} className="type-h2 mt-1 wrap-anywhere outline-none">
          {wallet ? walletName(wallet) : card === null ? (ru ? "Адрес не найден" : "Address not found") : (ru ? "Адрес на радаре" : "Radar address")}
        </h2>
      </div>
      <Link href={closeHref} scroll={false} aria-label={ru ? "Закрыть" : "Close"} className={`${buttonClass("quiet", "icon")} -mr-2 shrink-0`}>
        <X aria-hidden className="size-5" />
      </Link>
    </header>
    <div aria-live="polite" className="space-y-3 empty:hidden">
      {failed && <Notice kind="error" title={ru ? "Адрес не загрузился" : "The address did not load"} action={retry}>
        {ru ? "Данные радара не изменились. Повторите загрузку." : "Your radar data is unchanged. Try loading again."}</Notice>}
      {said && <Notice kind={said.kind}>{said.text}</Notice>}
    </div>
    {card === undefined ? !failed && <p role="status" className="text-ink-soft">{ru ? "Загружаем адрес…" : "Loading the address…"}</p>
      : card === null ? <Notice kind="warn">{ru ? "Этого адреса нет на вашем радаре: его сняли, или ссылка неполная." : "This address is not on your radar: it was removed, or the link is incomplete."}</Notice>
        : <Body card={card} token={token} lang={lang} done={done} />}
  </section>;
}

function Body({ card, token, lang, done }: { card: CardData; token: string; lang: Lang; done: Done }) {
  const ru = lang === "ru";
  const { wallet, entries, latest } = card;
  const point = wallet.history.find(item => item.id === wallet.report_id);
  const end = point ? radarEnd(wallet, point) : undefined;
  // Personal lists never raise the public risk: a check whose only news is a personal match is history, not «почему вырос».
  const rise = entries.find(entry => entry.rise.some(reason => reason.kind !== "personal_list"));
  return <>
    <div className="space-y-4">
      <AddressText value={wallet.address} copy lang={lang} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {wallet.level && wallet.score !== null ? <>
          <RiskBadge level={wallet.level} lang={lang} />
          <span className="flex items-baseline gap-1.5"><span className="type-number">{wallet.score}</span><span className="text-ink-soft">{ru ? "из 100" : "of 100"}</span></span>
        </> : <span className="text-ink-soft">{ru ? "Балла пока нет: последняя проверка неполная." : "No score yet: the last check is incomplete."}</span>}
        {!wallet.active && <Badge icon={<Pause aria-hidden />}>{ru ? "На паузе" : "Paused"}</Badge>}
      </div>
      <div className="grid gap-2">
        {wallet.report_id && <ButtonLink fullWidth href={reportPath(wallet.report_id, lang)}>{ru ? "Открыть отчёт" : "Open the report"}</ButtonLink>}
        <div className="flex items-center gap-2">
          {wallet.report_id && <ButtonLink className="min-w-0 flex-1" href={href(`/graphs/new?${reportSourceQuery({ kind: "saved", id: wallet.report_id })}`, lang)}>
            {ru ? "Открыть в графе" : "Open in graph"}</ButtonLink>}
          <WalletMenu key={`${wallet.label}:${wallet.active}`} wallet={wallet} token={token} lang={lang} done={done} />
        </div>
      </div>
    </div>
    <Part title={ru ? "Почему вырос риск" : "Why the risk rose"}>
      {rise ? <Rise entry={rise} newest={rise === entries[0]} chain={wallet.chain} lang={lang} />
        : <p className="type-small">{ru ? "За 30 дней риск не вырос: проверки не нашли нового совпадения со списком, нового фактора, более высокого уровня или балла."
          : "The risk did not rise in 30 days: no check found a new list match, a new factor, a higher level or a higher score."}</p>}
      {wallet.task && <Link className="link inline-flex min-h-11 items-center text-sm font-semibold" href={href(taskPath(wallet.task.id, true), lang)}>
        {ru ? `Сигналы во «Входящих»: ${wallet.task.signal_count}` : `Signals in the inbox: ${wallet.task.signal_count}`}</Link>}
    </Part>
    {point && end !== undefined && <ScoreTrend history={wallet.history} latest={point} end={end} lang={lang} />}
    <Factors flags={latest?.flags} chain={wallet.chain} lang={lang} />
    <Checks wallet={wallet} lang={lang} />
    <Counterparties latest={latest} wallet={wallet} lang={lang} />
    <div className="border-t border-rule pt-3">
      <Disclosure summary={ru ? "Все проверки адреса" : "All checks of the address"} count={entries.length}>
        <History entries={entries} lang={lang} />
        {/* Radar signals from before the move into «Входящие» stay in the address history, read-only (ADR-047). */}
        <p className="type-small text-ink-soft">{ru ? "Сигналы радара до переноса и другие упоминания адреса:" : "Radar signals before the move and other mentions:"}{" "}
          <Link className="link inline-flex min-h-11 items-center" href={href(`/address-history?${new URLSearchParams({ address: wallet.address })}`, lang)}>
            {ru ? "где встречался адрес" : "address mentions"}</Link></p>
      </Disclosure>
    </div>
  </>;
}

/** A part of the inspector, which is one card: parts are divided by a line, never boxed. */
function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return <section aria-labelledby={id} className="space-y-3 border-t border-rule pt-5">
    <h3 id={id} className="type-h3">{title}</h3>
    {children}
  </section>;
}

/** «Почему вырос»: each reason of the check in words; a personal match is the owner's alone and never part of the score. */
function Rise({ entry, newest, chain, lang }: { entry: HistoryEntry; newest: boolean; chain: Chain; lang: Lang }) {
  const ru = lang === "ru";
  const flag = (code: string) => entry.flags.find(item => item.code === code);
  const line = (reason: RiseReason): ReactNode => {
    switch (reason.kind) {
      case "list":
      case "flag": {
        const found = flag(reason.code);
        const text = found ? flagText(found, lang, chain) : { title: reason.code };
        return <><p className="flex flex-wrap items-center gap-2"><Badge tone={reason.kind === "list" ? "critical" : "attention"}>
          {reason.kind === "list" ? (ru ? "Новое совпадение со списком" : "New list match") : (ru ? "Новый фактор" : "New factor")}</Badge>
          <span className="font-semibold">{text.title}</span></p>
          {text.detail && <p className="type-small text-ink-soft">{text.detail}</p>}</>;
      }
      case "level": return <p className="flex flex-wrap items-center gap-2"><span className="w-full">{ru ? "Уровень риска:" : "Risk level:"}</span>
        <RiskBadge level={reason.before} lang={lang} size="sm" /><span aria-hidden>→</span><span className="sr-only">{ru ? "стал" : "became"}</span>
        <RiskBadge level={reason.after} lang={lang} size="sm" /></p>;
      case "score": return <p className="tabular-nums">{ru ? "Балл" : "Score"}: {reason.reference} → {reason.score}
        <span className="font-bold text-warn-text"> ↗ +{reason.score - reason.reference}</span></p>;
      case "personal_list": return <p>{reason.scope === "address" ? (ru ? "Адрес есть в вашем личном списке." : "The address is on your personal list.")
        : (ru ? "Контрагент есть в вашем личном списке." : "A counterparty is on your personal list.")}
        <span className="text-ink-soft"> {ru ? "Это видно только вам и на балл не влияет." : "Only you see this, and it does not change the score."}</span></p>;
    }
  };
  return <>
    <p className="type-small text-ink-soft">{ru ? "Проверка" : "Check of"} {fmtDateTime(entry.generated_at, lang)}&nbsp;UTC {ru ? "против отчёта перед ней." : "against the report before it."}</p>
    <ul className="divide-y divide-rule text-sm">{entry.rise.map((reason, index) => <li key={index} className="space-y-1 py-2.5">{line(reason)}</li>)}</ul>
    <p className="flex flex-wrap gap-x-5 text-sm">
      <a className="link inline-flex min-h-11 items-center" href={reportPath(entry.id, lang)}>{ru ? "Отчёт этой проверки" : "Report of this check"}</a>
      <a className="link inline-flex min-h-11 items-center" href={reportPath(entry.previous, lang)}>{ru ? "Отчёт до роста" : "Report before the rise"}</a>
    </p>
    {!newest && <p className="type-small text-ink-soft">{ru ? "После этой проверки отчёт ещё менялся: что было дальше — в «Все проверки адреса»."
      : "The report changed again after this check: see «All checks of the address»."}</p>}
  </>;
}

/** The score over the 30 days up to the last full check, in steps: a score holds from its report until the next one, the last until that check. */
function ScoreTrend({ history, latest, end, lang }: { history: RadarPoint[]; latest: RadarPoint; end: number; lang: Lang }) {
  const ru = lang === "ru";
  const start = end - 30 * DAY;
  const points = radarTrend(history, latest, 30, end);
  const now = hasRadarScore(latest) ? latest.score : null;
  const scores = points.flatMap(point => point.score === null ? [] : [point.score]);
  // The report in effect at the start may be older: its score opens the line at the left edge, without a dot.
  const x = (time: number) => 34 + 276 * (Math.max(time, start) - start) / (end - start);
  const y = (score: number) => 86 - .76 * score;
  const line = points.map((point, index) => {
    const before = points[index - 1];
    return point.score === null ? "" : `${!before || before.score === null ? `M${x(point.time)},` : "V"}${y(point.score)}H${x(points[index + 1]?.time ?? end)}`;
  }).join("");
  const axis = (time: number) => new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", timeZone: "UTC" }).format(time);
  const label = now === null ? (ru ? "Балл последнего отчёта не определён." : "The score of the latest report is not known.")
    : ru ? `Балл за 30 дней: сейчас ${now}, от ${Math.min(now, ...scores)} до ${Math.max(now, ...scores)}.`
      : `Score over 30 days: now ${now}, from ${Math.min(now, ...scores)} to ${Math.max(now, ...scores)}.`;
  return <Part title={ru ? "Балл за 30 дней" : "Score over 30 days"}>
    <figure className="space-y-2">
      <svg viewBox="0 0 320 112" role="img" aria-label={label} className="w-full text-ink-soft">
        {[0, 50, 100].map(tick => <g key={tick}>
          <line x1="30" x2="310" y1={y(tick)} y2={y(tick)} stroke="currentColor" strokeOpacity=".25" />
          <text x="26" y={y(tick) + 4} fill="currentColor" textAnchor="end" fontSize="11">{tick}</text>
        </g>)}
        {line && <path d={line} fill="none" stroke="var(--brand)" strokeWidth="2" strokeLinejoin="round" />}
        {points.map(item => item.score !== null && item.time >= start && <circle key={item.id} cx={x(item.time)} cy={y(item.score)} r="3.2" fill="var(--brand)">
          <title>{axis(item.time)} · {item.score}</title></circle>)}
        <text x="34" y="106" fontSize="11" fill="currentColor">{axis(start)}</text>
        <text x="310" y="106" fontSize="11" fill="currentColor" textAnchor="end">{axis(end)}</text>
      </svg>
      <figcaption className="type-small text-ink-soft">{label} {ru ? "Точка — сохранённый отчёт: балл держится до следующего. Разрыв — смена методики или проверка без балла."
        : "A dot is a saved report: the score holds until the next one. A gap is a change of methodology or a check without a score."}</figcaption>
    </figure>
  </Part>;
}

/** The factors of the latest report, gravest first, each with its severity in a pill. */
function Factors({ flags, chain, lang }: { flags: RiskFlag[] | undefined; chain: Chain; lang: Lang }) {
  const ru = lang === "ru";
  const sorted = [...flags ?? []].sort((a, b) => GRAVITY[b.severity] - GRAVITY[a.severity]);
  return <Part title={ru ? "Из чего сложился балл" : "What makes the score"}>
    {sorted.length ? <ul className="divide-y divide-rule">{sorted.map((flag, index) => {
      const text = flagText(flag, lang, chain);
      return <li key={`${flag.code}:${index}`} className="flex items-start justify-between gap-3 py-3">
        <div className="min-w-0"><p className="text-sm font-semibold">{text.title}</p>{text.detail && <p className="type-small text-ink-soft">{text.detail}</p>}</div>
        <SeverityBadge severity={flag.severity} lang={lang} />
      </li>;
    })}</ul> : <p className="type-small">{ru ? "В последнем отчёте нет факторов риска: балл 0." : "The latest report has no risk factors: the score is 0."}</p>}
    <p className="type-small text-ink-soft">{ru ? "Балл идёт от самого тяжёлого фактора, остальные добавляют понемногу; наблюдения балл не меняют." : "The score follows the gravest factor and the others add a little; observations do not change it."}
      {" "}{ru ? "Уровни" : "Levels"}: {(["low", "medium", "high"] as const).map((level, index) => <Fragment key={level}>{index ? ", " : ""}
        <span className="whitespace-nowrap">{getDict(lang).level[level].toLowerCase()} {LEVELS[level]}</span></Fragment>)}.</p>
  </Part>;
}

/** The last full check and the next window; an unfinished check says why; the cases of the address. */
function Checks({ wallet, lang }: { wallet: MonitoredWallet; lang: Lang }) {
  const ru = lang === "ru";
  const eligible = Date.parse(wallet.next_check_at ?? "");
  const slot = wallet.active && Number.isFinite(eligible) ? monitorWindow(eligible, Boolean(wallet.last_error)) : undefined;
  return <Part title={ru ? "Проверки" : "Checks"}>
    <dl className="grid gap-3 text-sm">
      <div><dt className="text-ink-soft">{ru ? "Последняя полная" : "Last full check"}</dt>
        <dd className="font-semibold">{wallet.last_checked_at ? <>{fmtDateTime(wallet.last_checked_at, lang)}&nbsp;UTC</> : "—"}</dd></div>
      <div><dt className="text-ink-soft">{wallet.active && wallet.last_error ? (ru ? "Окно повтора" : "Retry window") : (ru ? "Следующая" : "Next check")}</dt>
        <dd className="font-semibold">{slot ? <time dateTime={new Date(slot.start).toISOString()}>{fmtDate(slot.start, lang)} · {utcHour.format(slot.start)}–{utcHour.format(slot.end)}&nbsp;UTC</time>
          : wallet.active ? "—" : (ru ? "на паузе: не проверяем" : "paused: not checked")}</dd></div>
    </dl>
    {wallet.last_error && <Notice kind="warn">{failureText(wallet.last_error, ru)}</Notice>}
    {wallet.cases.length > 0 && <div className="text-sm"><p className="text-ink-soft">{ru ? "Кейсы адреса" : "Cases of the address"}</p>
      <ul>{wallet.cases.map(item => <li key={item.id}>
        <Link className="link inline-flex min-h-11 items-center wrap-anywhere" href={href(`/cases/${item.id}`, lang)}>{item.title}</Link></li>)}</ul></div>}
  </Part>;
}

/** The counterparties of the latest report with our own labels, and where its funds came from and went (saved report only). */
function Counterparties({ latest, wallet, lang }: { latest: CardData["latest"]; wallet: MonitoredWallet; lang: Lang }) {
  const ru = lang === "ru";
  const d = getDict(lang);
  const btc = wallet.chain === "bitcoin";
  const amount = (value: number) => `${btc ? value.toLocaleString(d.locale, { maximumFractionDigits: 8 }) : fmtUsdt(value, lang)} ${btc ? "BTC" : "USDT"}`;
  const rows = latest?.counterparties ?? [];
  return <Part title={d.report.counterpartiesTitle}>
    <p className="type-small text-ink-soft">{ru ? "По последнему отчёту радара. Метки — только наши: OFAC SDN, заморозка USDT и известные сервисы."
      : "From the latest radar report. Labels are our own only: OFAC SDN, the USDT freeze and known services."}</p>
    {rows.length ? <ul className="divide-y divide-rule">{rows.map(party => {
      const received = btc ? party.btcIn ?? 0 : party.inUsdt, sent = btc ? party.btcOut ?? 0 : party.outUsdt;
      return <li key={party.address} className="space-y-1 py-2.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <AddressText value={party.address} display="short" lang={lang} />
          {party.flags.includes("OFAC_SDN") && <Badge tone="critical">{d.report.tag.ofac}</Badge>}
          {party.flags.includes("USDT_FROZEN") && <Badge tone="critical">{d.report.tag.frozen}</Badge>}
          {(party.serviceLabels ?? []).map(service => <Badge key={service}>{service}</Badge>)}
        </div>
        <p className="type-small text-ink-soft tabular-nums">{[
          received > 0 && `${ru ? "получено" : "received"} ${amount(received)}`,
          sent > 0 && `${ru ? "отправлено" : "sent"} ${amount(sent)}`,
          `${ru ? "переводов" : "transfers"}: ${party.txCount}`,
          fmtDate(party.lastSeen, lang),
        ].filter(Boolean).join(" · ")}</p>
      </li>;
    })}</ul> : <p className="type-small">{ru ? "В последнем отчёте контрагентов нет." : "The latest report has no counterparties."}</p>}
    {rows.length === COUNTERPARTY_CAP && <p className="type-small text-ink-soft">{d.report.counterpartiesNote(COUNTERPARTY_CAP)}</p>}
    {latest && <div className="flex flex-wrap gap-2">
      {(["fund-sources", "fund-destinations"] as const).map(mode => <ButtonLink key={mode} size="sm"
        href={href(fundSourcePath({ chain: wallet.chain, address: wallet.address, page: 0, report: latest.id, mode }), lang)}>
        {mode === "fund-sources" ? (ru ? "Источники средств" : "Where funds came from") : (ru ? "Куда ушли" : "Where funds went")}</ButtonLink>)}
    </div>}
  </Part>;
}

/** Every saved check of the window against the report before it, newest first (CA-8: a fall is history too). */
function History({ entries, lang }: { entries: HistoryEntry[]; lang: Lang }) {
  const ru = lang === "ru";
  const level = getDict(lang).level;
  if (!entries.length) return <p className="type-small text-ink-soft">{ru ? "За 30 дней отчёт адреса не менялся." : "The address report did not change in 30 days."}</p>;
  return <>
    <p className="type-small text-ink-soft">{ru ? "Проверки за 30 дней, после которых отчёт изменился; каждая — против отчёта перед ней. Проверка без изменений отчёт не сохраняет."
      : "Checks of the last 30 days that changed the report, each against the report before it. A check without changes saves no report."}</p>
    <ol className="divide-y divide-rule">{entries.map(entry => {
      const { risk, methodology, personalLists, transactions } = entry;
      const fell = risk?.previousScore !== undefined && risk.score < risk.previousScore;
      const lines = [
        risk && `${ru ? "Риск" : "Risk"}: ${level[risk.before]} → ${level[risk.after]}, ${ru ? "балл" : "score"} ${risk.previousScore === undefined ? risk.score : `${risk.previousScore} → ${risk.score}`}`,
        methodology && `${ru ? "Методика" : "Methodology"}: ${methodology.before ?? "—"} → ${methodology.after ?? "—"}${ru ? "; баллы разных методик не сравниваются" : "; scores of different methodologies are not compared"}`,
        personalLists && `${ru ? "Совпадения с вашими списками" : "Matches with your lists"}: ${personalLists.before} → ${personalLists.after}${ru ? " (видно только вам)" : " (only you see this)"}`,
        transactions && `${ru ? "Новых переводов в отчёте" : "New transfers in the report"}: ${transactions}`,
      ].filter((line): line is string => !!line);
      return <li key={entry.id} className="space-y-1 py-3">
        <p className="flex flex-wrap items-center gap-2"><span className="type-meta">{fmtDateTime(entry.generated_at, lang)}&nbsp;UTC</span>
          {entry.rise.some(reason => reason.kind !== "personal_list") ? <Badge tone="attention" icon={<ArrowUpRight aria-hidden />}>{ru ? "Рост" : "Rise"}</Badge>
            : fell && <Badge icon={<ArrowDownRight aria-hidden />}>{ru ? "Снижение" : "Fall"}</Badge>}</p>
        <ul className="text-sm">{(lines.length ? lines : [ru ? "Изменился охват проверки." : "The check coverage changed."]).map(text => <li key={text}>{text}</li>)}</ul>
        <a className="link inline-flex min-h-11 items-center text-sm" href={reportPath(entry.id, lang)}>{ru ? "Отчёт проверки" : "Check report"}</a>
      </li>;
    })}</ol>
  </>;
}

/** The rule of a radar signal (ADR-047) in one sentence, under the tiles of the radar; the number comes from RISE_POINTS. */
export function riseRule(lang: Lang) {
  return lang === "ru"
    ? `Сигнал приходит во «Входящие», только когда риск вырос: новое совпадение с OFAC SDN или списком заморозки USDT, новый или более тяжёлый фактор, более высокий уровень или балл на ${RISE_POINTS} и больше выше опорного — самого низкого сравнимого балла после прошлого сигнала.`
    : `A signal reaches the inbox only when the risk rises: a new OFAC SDN or USDT freeze list match, a new or graver factor, a higher level, or a score ${RISE_POINTS} or more above the reference, the lowest comparable score since the last signal.`;
}

/** The rest of how the radar counts a rise, under «Как считается рост». */
export function RiseRules({ lang }: { lang: Lang }) {
  const ru = lang === "ru";
  return <div className="space-y-4">
    <ul className="list-disc space-y-1 pl-5 text-sm">
      <li>{ru ? "Снижение риска, новые переводы и пропавший фактор остаются в истории адреса: сигнала нет." : "A fall, new transfers and a factor that went away stay in the address history: no signal."}</li>
      <li>{ru ? "Баллы разных методик не сравниваются: после смены методики сигнал дают только новые совпадения со списками. Неполная проверка сигнала не даёт."
        : "Scores of different methodologies are not compared: after a change only new list matches give a signal. An incomplete check gives none."}</li>
      <li>{ru ? "Совпадение с вашим личным списком видно только вам: на балл не влияет и сигнала не даёт." : "A match with your personal list is yours alone: it does not change the score and gives no signal."}</li>
      <li>{ru ? "«24 часа», «7 дней» и «30 дней» — разница балла последней проверки и сравнимого отчёта на начало срока. Столбец дня — сколько адресов в этот день получили балл выше прежнего."
        : "«24 hours», «7 days» and «30 days» are the score of the last check minus the comparable report at the start. A day's bar counts the addresses whose score rose that day."}</li>
    </ul>
    <MonitoringCoverage lang={lang} />
  </div>;
}

/**
 * «Ещё» of a radar address (05-app.md §в): check now, pause or resume, the label, and last «Снять с радара…» in a dialog that
 * names the address. The inspector reloads the address after each answer.
 */
function WalletMenu({ wallet, token, lang, done }: { wallet: MonitoredWallet; token: string; lang: Lang; done: Done }) {
  const ru = lang === "ru";
  const [busy, setBusy] = useState<string>();
  const [dialog, setDialog] = useState<"rename" | "remove">();
  const [label, setLabel] = useState(wallet.label ?? "");
  const baseline = wallet.report_id, checkedAt = wallet.last_checked_at;
  async function act(body: Record<string, string>, text: (answer: { changed?: boolean; signal?: boolean }) => string) {
    setBusy(body.action);
    try {
      const response = await ownerFetch("/api/monitoring", token, { method: "POST", json: { ...body, id: wallet.id } });
      const answer = await response.json().catch(() => ({}));
      if (body.action === "check") window.dispatchEvent(new Event("tasks-changed"));
      if (response.ok) done({ kind: "info", text: text(answer), removed: body.action === "archive" });
      else done({ kind: "error", text: answer.error === "monitor_failed" ? failureText(answer.reason, ru) : monitorActionError(answer.error ?? "", ru) });
    } catch {
      done({ kind: "error", text: monitorActionError("", ru) });
    } finally {
      setBusy(undefined);
      setDialog(undefined);
    }
  }
  const working = busy === "check" ? (ru ? "Проверяем…" : "Checking…") : busy ? (ru ? "Сохраняем…" : "Saving…") : undefined;
  return <>
    <MoreMenu label={working ?? (ru ? "Ещё" : "More")}>
      {wallet.active && baseline && checkedAt && <Button variant="quiet" size="sm" disabled={!!busy}
        onClick={() => void act({ action: "check", baseline, checkedAt }, answer => answer.signal
          ? (ru ? "Риск вырос: сигнал отправлен во «Входящие»." : "The risk rose: a signal went to the inbox.")
          : answer.changed ? (ru ? "Отчёт изменился, но риск не вырос: сигнала нет." : "The report changed, but the risk did not rise: no signal.")
            : (ru ? "Проверка завершена. Изменений нет." : "Check complete. No changes."))}>{ru ? "Проверить сейчас" : "Check now"}</Button>}
      <Button variant="quiet" size="sm" disabled={!!busy} onClick={() => void act({ action: wallet.active ? "pause" : "resume" }, () => wallet.active
        ? (ru ? "Радар приостановлен: адрес не проверяется, пока вы его не возобновите." : "Paused: the address is not checked until you resume it.")
        : (ru ? "Проверки возобновлены." : "Checks resumed."))}>{wallet.active ? (ru ? "Пауза" : "Pause") : (ru ? "Возобновить" : "Resume")}</Button>
      <Button variant="quiet" size="sm" disabled={!!busy} onClick={() => setDialog("rename")}>{ru ? "Подпись…" : "Label…"}</Button>
      <Button variant="quietDanger" size="sm" disabled={!!busy} onClick={() => setDialog("remove")}>{ru ? "Снять с радара…" : "Remove from the radar…"}</Button>
    </MoreMenu>
    {dialog === "rename" && <ConfirmDialog open tone="primary" busy={!!busy} title={ru ? `Подпись для ${walletName(wallet)}` : `Label for ${walletName(wallet)}`}
      confirmLabel={ru ? "Сохранить подпись" : "Save label"} cancelLabel={ru ? "Отмена" : "Cancel"} onCancel={() => setDialog(undefined)}
      onConfirm={() => void act({ action: "rename", label }, () => ru ? "Подпись сохранена." : "Label saved.")}>
      <form className="text-ink" onSubmit={event => { event.preventDefault(); void act({ action: "rename", label }, () => ru ? "Подпись сохранена." : "Label saved."); }}>
        <Field label={ru ? "Подпись" : "Label"} hint={ru ? "До 60 знаков. Пустая подпись — адрес вместо имени." : "Up to 60 characters. Empty shows the address instead."}>
          <Input name="label" maxLength={60} autoComplete="off" value={label} onChange={event => setLabel(event.target.value)} />
        </Field>
      </form>
    </ConfirmDialog>}
    {dialog === "remove" && <ConfirmDialog lang={lang} open busy={!!busy} title={ru ? `Снять ${walletName(wallet)} с радара?` : `Remove ${walletName(wallet)} from the radar?`}
      confirmLabel={ru ? "Снять с радара" : "Remove from the radar"} cancelLabel={ru ? "Отмена" : "Cancel"} onCancel={() => setDialog(undefined)}
      onConfirm={() => void act({ action: "archive" }, () => ru ? "Адрес снят с радара." : "The address left the radar.")}>
      <p className="break-all font-mono text-sm" translate="no">{wallet.address}</p>
      <p className="mt-2">{ru ? "Проверки прекратятся. Сигналы, кейсы и отчёты сохранятся." : "Checks stop. Signals, cases and reports are kept."}</p>
    </ConfirmDialog>}
  </>;
}
