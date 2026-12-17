import type { ReactNode } from "react";
import { AddressText } from "@/components/ui/AddressText";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { APPROVAL_LABEL } from "@/core/codes";
import { POLICY_LABEL, QUALITY_LABELS, RUN_STATE_LABELS } from "@/core/evidence/run";
import { utcMinute } from "@/core/tasks/TaskList";
import { fmtDate, fmtDateTime, href, type Lang } from "@/lib/i18n";
import { VERSION_STATE_LABELS, type RunView, type SegmentBody, type VersionRecord } from "./model";

/*
 * What the pages of «Схемы» and «Запуски» show, without state of their own: the versions of a scheme, the outcome of a
 * run, the steps it took, its sums and the sources of the rules. A version requested and approved by the same person is
 * marked «одобрено автором» wherever it is named (C-23, engine test 19).
 */

type Source = "own" | { url: string; ref?: string; readOn?: string };
type Basis = { title: string; url: string };
type Row = { id: string; source?: Source; basis?: Basis };
type DocShape = {
  steps?: { id: string; name?: string; type?: string; config?: { rows?: Row[]; otherwise?: Omit<Row, "id"> } }[];
  params?: Record<string, { description?: string; source?: Source; basis?: Basis }>;
};

/** The text of a version as a document for its names and sources; null when it is not readable. */
function versionDoc(text: string | null): DocShape | null {
  if (!text) return null;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value as DocShape : null;
  } catch {
    return null;
  }
}

const external = (url: string, label: ReactNode) => <a className="link break-all" href={url} target="_blank" rel="noopener noreferrer">{label}</a>;

/** A table of design A: in a card from 640 px; below that its rows are cards of their own (DataTable). */
export function TableCard({ title, children }: { title?: string; children: ReactNode }) {
  return <div className="sm:rounded-card sm:border sm:border-rule sm:bg-surface sm:p-6 sm:shadow-card">
    {title && <h2 className="type-h2 mb-4">{title}</h2>}
    {children}
  </div>;
}

/** A pill keeps the first line of a table cell level with the text of the cells beside it. */
export const PillCell = ({ children }: { children: ReactNode }) => <span className="-my-0.75 inline-flex max-w-full flex-wrap gap-1.5 align-top">{children}</span>;

/** The state of a version as a pill, with «одобрено автором» in the same words. */
function VersionState({ version, lang }: { version: VersionRecord; lang: Lang }) {
  const label = `${VERSION_STATE_LABELS[version.state][lang]}${version.approval === "self" ? ` · ${APPROVAL_LABEL[lang]}` : ""}`;
  return version.state === "live" ? <StatusBadge status="ok">{label}</StatusBadge>
    : version.state === "requested" ? <Badge tone="sun">{label}</Badge>
    : version.state === "rejected" ? <Badge tone="danger">{label}</Badge>
    : <StatusBadge status="closed">{label}</StatusBadge>;
}

export function VersionTable({ versions, lang }: { versions: VersionRecord[]; lang: Lang }) {
  const ru = lang === "ru";
  return <TableCard title={ru ? "Версии" : "Versions"}><DataTable caption={ru ? "Версии схемы" : "Versions of the scheme"} rows={[...versions].reverse()}
    rowKey={version => String(version.n)}
    empty={<EmptyState title={ru ? "Версий пока нет" : "No versions yet"}
      text={ru ? "«Выпустить» замораживает проверенный черновик как следующую версию." : "«Release» freezes the checked draft as the next version."} />}
    columns={[
      { key: "n", header: ru ? "Версия" : "Version", primary: true, render: version =>
        <span className="whitespace-nowrap font-semibold">{ru ? "Версия" : "Version"} {version.n}</span> },
      { key: "state", header: ru ? "Статус" : "Status", render: version => <PillCell>
        <VersionState version={version} lang={lang} />
        {!version.intact && <Badge tone="danger">{ru ? "сумма не сходится" : "sum mismatch"}</Badge>}
      </PillCell> },
      { key: "requested", header: ru ? "Запрос (UTC)" : "Requested (UTC)", render: version =>
        <span className="type-meta whitespace-nowrap">{utcMinute(version.requestedAt, lang)}</span> },
      { key: "decided", header: ru ? "Решение (UTC)" : "Decided (UTC)", render: version =>
        <span className="type-meta whitespace-nowrap">{version.decidedAt ? utcMinute(version.decidedAt, lang) : "—"}</span> },
      { key: "note", header: ru ? "Комментарий" : "Comment", hideOnPhone: true, render: version => version.note ?? "—" },
      { key: "sha", header: "SHA-256", hideOnPhone: true, render: version => <AddressText value={version.sha256} kind="hash" display="short" lang={lang} /> },
    ]} /></TableCard>;
}

/** Where each rule and parameter comes from: the owner's own heuristic, or a link with the point and the date read (C-42). */
export function RuleSources({ text, lang }: { text: string | null; lang: Lang }) {
  const ru = lang === "ru";
  const doc = versionDoc(text);
  const items: { at: string; source?: Source; basis?: Basis }[] = [];
  for (const step of doc?.steps ?? []) {
    for (const row of step.config?.rows ?? []) items.push({ at: `${step.name ?? step.id} · ${row.id}`, source: row.source, basis: row.basis });
    if (step.config?.otherwise) items.push({ at: `${step.name ?? step.id} · ${ru ? "иначе" : "otherwise"}`, ...step.config.otherwise });
  }
  for (const [name, param] of Object.entries(doc?.params ?? {})) items.push({ at: `${ru ? "Параметр" : "Parameter"} ${name}`, ...param });
  if (!items.length) return <p className="text-sm text-ink-soft">{ru ? "В схеме нет правил." : "The scheme has no rules."}</p>;
  return <ul className="space-y-2 text-sm">{items.map(item => <li key={item.at}>
    <p className="font-medium">{item.at}</p>
    <p className="text-ink-soft">{item.source === "own" ? (ru ? "Своя эвристика" : "Own heuristic")
      : item.source ? <>{external(item.source.url, item.source.ref ?? item.source.url)}{item.source.readOn && ` · ${ru ? "прочитано" : "read on"} ${item.source.readOn}`}</>
      : (ru ? "Источник не указан" : "No source given")}
      {item.basis && <> · {ru ? "основа" : "basis"}: {external(item.basis.url, item.basis.title)}</>}</p>
  </li>)}</ul>;
}

/** The quality of a run's data as a pill: incomplete data is a warning. */
export function RunQuality({ quality, lang }: { quality: keyof typeof QUALITY_LABELS; lang: Lang }) {
  return <Badge tone={quality === "partial" ? "warn" : "neutral"}>{QUALITY_LABELS[quality][lang]}</Badge>;
}

/** The outcome of a run: the owner's policy, the quality of its data, the scheme version with its approval, the subject. */
export function RunSummary({ view, lang }: { view: RunView; lang: Lang }) {
  const ru = lang === "ru";
  const body = view.segments[0]?.body ?? null;
  const term = "text-ink-soft";
  return <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[minmax(0,12rem)_1fr]">
    <dt className={term}>{ru ? "Итог" : "Outcome"}</dt>
    <dd><span className="font-mono font-semibold">{body?.outcome ?? "—"}</span> · {POLICY_LABEL[lang]}</dd>
    <dt className={term}>{ru ? "Состояние" : "State"}</dt>
    <dd>{body ? <PillCell>
      {body.state === "succeeded" ? <StatusBadge status="ok">{RUN_STATE_LABELS.succeeded[lang]}</StatusBadge>
        : <Badge tone={body.state === "failed" ? "danger" : "warn"}>{RUN_STATE_LABELS[body.state][lang]}</Badge>}
      <RunQuality quality={body.quality} lang={lang} />
    </PillCell> : "—"}</dd>
    <dt className={term}>{ru ? "Схема" : "Scheme"}</dt>
    <dd>{view.flow.name} · {ru ? "версия" : "version"} {view.flow.n}{view.flow.approval === "self" && ` · ${APPROVAL_LABEL[lang]}`}</dd>
    <dt className={term}>{ru ? "Адрес" : "Address"}</dt>
    <dd className="break-all font-mono">{body ? body.input.report.address : "—"}</dd>
    <dt className={term}>{ru ? "Время (UTC)" : "Time (UTC)"}</dt>
    <dd className="font-mono">{body ? `${utcMinute(body.at.started, lang, true)} – ${utcMinute(body.at.finished, lang, true)}` : "—"}</dd>
  </dl>;
}

/** The steps a run took, by their names in its version, with the rows that fired and the answers it did not know. */
export function RunSteps({ body, version, lang }: { body: SegmentBody; version: string | null; lang: Lang }) {
  const ru = lang === "ru";
  const names = new Map((versionDoc(version)?.steps ?? []).map(step => [step.id, step.name ?? step.id]));
  return <div className="space-y-3 text-sm">
    <p>{ru ? "Отчёт" : "Report"}: <a className="link" href={`${href("/risk-reports", lang)}?report=${body.input.report.id}`}>{body.input.report.id}</a>
      {body.input.sha256 && <span className="text-ink-soft"> · SHA-256 <span className="break-all font-mono">{body.input.sha256}</span></span>}</p>
    <ol className="list-decimal space-y-1 pl-5">{body.trace.map((entry, index) => <li key={`${entry.s}:${index}`}>
      {names.get(entry.s) ?? entry.s}{entry.port && <span className="text-ink-soft"> → {entry.port}</span>}
      {entry.hit?.length ? <span className="text-ink-soft"> · {ru ? "сработали" : "fired"} {entry.hit.join(", ")}</span> : null}
      {entry.unknown?.length ? <span className="text-ink-soft"> · {ru ? "неизвестно" : "unknown"} {entry.unknown.join(", ")}</span> : null}
    </li>)}</ol>
    {body.fault && <p className="text-danger-text">{ru ? "Остановка" : "Stop"}: {body.fault.code}{body.fault.step && ` · ${names.get(body.fault.step) ?? body.fault.step}`}</p>}
  </div>;
}

/** The sums that tie the run to its version and to the journal (C-22). */
export function RunSums({ view, lang }: { view: RunView; lang: Lang }) {
  const ru = lang === "ru";
  const line = (label: string, value: ReactNode) => <p><span className="text-ink-soft">{label}: </span><span className="break-all font-mono">{value}</span></p>;
  return <div className="space-y-1 text-sm">
    {line(ru ? "Версия схемы" : "Scheme version", view.flow.sha256)}
    {view.segments.map(segment => <div key={segment.seg}>
      {line(`${ru ? "Сегмент" : "Segment"} ${segment.seg}`, `${segment.sha256}${segment.intact ? "" : ru ? " · не сходится" : " · mismatch"}`)}
    </div>)}
    {line(ru ? "Строка журнала" : "Journal row", view.journal ? `${view.journal.seq} · ${view.journal.sha256}` : "—")}
  </div>;
}

/**
 * The list entries a run named, read now for this page: the list, when the entry was added and its expiry mark (C-41).
 * They show the list as it is today: an address added again keeps its entry, so its state today is not the state the
 * run saw (review F4). What the run read is in its own text, under «Шаги и входы».
 */
export function RunEntries({ view, lang }: { view: RunView; lang: Lang }) {
  const ru = lang === "ru";
  if (!view.entries.length) return null;
  const today = new Date().toISOString().slice(0, 10);
  const state = (until: string | null) => {
    if (!until) return ru ? "действует" : "valid";
    const date = fmtDate(Date.parse(`${until}T00:00:00Z`), lang, "long");
    return until < today ? `${ru ? "срок закончился" : "ended"} ${date}` : `${ru ? "действует до" : "valid until"} ${date}`;
  };
  return <>
    <p className="mb-2 text-sm text-ink-soft">{ru ? "Состояние на сегодня, а не на время запуска. Что прочитал запуск — в «Шагах и входах»."
      : "Their state as of today, not at the time of the run. What the run read is under «Steps and inputs»."}</p>
    <ul className="space-y-1 text-sm">{view.entries.map(entry => <li key={entry.entryId}>
      {entry.listName ?? (ru ? "Список удалён" : "List removed")} · {ru ? "добавлена" : "added"} {fmtDateTime(entry.addedAt, lang)} UTC
      {` · ${ru ? "на сегодня" : "as of today"}: ${state(entry.validUntil)}`}
    </li>)}</ul>
  </>;
}
