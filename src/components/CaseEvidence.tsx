"use client";

import type { Chain } from "@/lib/risk/types";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { assistantPath, caseVersionPath } from "@/lib/cases/assistant-location";
import { AnalyzeTransactionLink } from "@/components/AnalyzeTransactionLink";
import { buildCaseGraph, type CaseSignal, type CaseSnapshot, type CaseView } from "@/lib/cases/model";
import { caseSignalEnvelope, signalHeading, signalLines } from "@/core/signals/model";
import { savedQuality } from "@/lib/risk/graph";
import { qualityLines } from "@/lib/risk/check-quality";
import { caseEvidenceAnchor, caseEvidenceItems, caseEvidenceTransfers, casePathAnchor, evidenceKindLabels, type CaseTransfer } from "@/lib/cases/evidence";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { transactionUrl } from "@/lib/risk/evidence";
import { chainLabel } from "@/lib/chains/chain";
import { Input, Select, Field } from "@/components/ui/Field";
import { Button } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { APPROVAL_LABEL } from "@/core/codes";
import { caseRuns, POLICY_LABEL, QUALITY_LABELS, RUN_STATE_LABELS, type RunEvidence } from "@/core/evidence/run";

const pageSize = 10;

export function CaseEvidence({ view, lang, initialSearch = "", threadId }: { threadId?: string; view: CaseView; lang: Lang; initialSearch?: string }) {
  const ru = lang === "ru";
  const { document, item, version } = view;
  const base = href(caseVersionPath(item.id, version, threadId), lang);
  const conversation = threadId && href(assistantPath({ id: item.id, version, thread: threadId }, item.archived), lang);
  const backToConversation = ru ? "Вернуться в беседу" : "Return to conversation";
  const [search, setSearch] = useState(initialSearch);
  const [chain, setChain] = useState<"all" | Chain>("all");
  const [limit, setLimit] = useState(pageSize);
  const [focus, setFocus] = useState<{ id: string }>();
  const items = useMemo(() => caseEvidenceItems(document), [document]);
  const transfers = useMemo(() => caseEvidenceTransfers(buildCaseGraph(document)), [document]);
  const snapshots = useMemo(() => new Map(document.snapshots.map(snapshot => [snapshot.id, snapshot])), [document]);
  const runs = useMemo(() => new Map(caseRuns(document).map(run => [run.id, run])), [document]);
  const sourceHashes = useMemo(() => new Map<string, string[]>([
    ...document.snapshots.map(item => [`attached_check:${item.id}`, item.graph.edges.flatMap(edge => (edge.transactions ?? []).map(tx => tx.txId))] as const),
    ...(document.deepChecks ?? []).map(item => [`deep_check:${item.id}`, (item.evidence ?? []).map(tx => tx.txId)] as const),
    ...(document.paths ?? []).map(item => [`path_saved:${item.id}`, item.hops.map(hop => hop.txId)] as const),
  ]), [document]);
  const bookmarks = document.addresses.filter(entry => !document.snapshots.some(s => s.address === entry.address && s.chain === entry.chain)
    && !document.deepChecks?.some(s => s.address === entry.address && s.chain === entry.chain));
  const query = search.trim().toLowerCase();
  const matches = (values: (string | undefined)[]) => !query || values.some(value => value?.toLowerCase().includes(query));
  const hashQuery = /^[a-f0-9]{8,64}$/.test(query);
  const visibleItems = items.filter(entry => (chain === "all" || chain === entry.chain)
    && (matches([entry.reference, entry.id, entry.address, entry.destination])
      || (hashQuery && matches(sourceHashes.get(`${entry.type}:${entry.id}`) ?? []))));
  const visibleTransfers = transfers.filter(entry => (chain === "all" || (chain === "bitcoin" ? entry.asset === "BTC" : entry.asset !== "BTC"))
    && matches([entry.from, entry.to, entry.txId]));

  useEffect(() => {
    const reveal = () => {
      const id = window.location.hash.slice(1);
      if (!/^case-evidence-E[1-9][0-9]{0,2}$/.test(id)) return;
      if (!window.document.getElementById(id)) {
        setSearch("");
        setChain("all");
        setLimit(pageSize);
      }
      setFocus({ id });
    };
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, []);

  useEffect(() => {
    if (focus) window.document.getElementById(focus.id)?.scrollIntoView();
  }, [focus]);

  return <section id="case-evidence" className="rounded-md border border-rule bg-surface min-w-0 scroll-mt-24 space-y-5 p-4 sm:p-5" aria-labelledby="case-evidence-title">
    <div>
      {conversation && <Link className="link float-right inline-flex min-h-11 items-center text-sm" href={conversation}>{backToConversation}</Link>}
      <h3 id="case-evidence-title" className="text-lg font-semibold">{ru ? "Доказательства" : "Evidence"}</h3>
      <p className="mt-1 text-sm text-ink-soft">
        {ru ? `Сохранённая версия ${version} · ${fmtDateTime(view.versionCreatedAt, lang)} UTC`
          : `Saved version ${version} · ${fmtDateTime(view.versionCreatedAt, lang)} UTC`}
      </p>
    </div>
    {bookmarks.length > 0 && <div className="text-sm"><Disclosure summary={ru ? "Адресные закладки без результата" : "Bookmarked addresses without a result"} count={bookmarks.length}>
      <ul>{bookmarks.map(entry => <li className="break-all" key={entry.chain + entry.address}>{chainLabel(entry.chain)} · {entry.address}</li>)}</ul>
    </Disclosure></div>}
    {(document.notes.trim() || document.monitorAlert) && <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
      {document.notes.trim() && <li><a className="link inline-flex min-h-11 items-center" href={`${base}#case-saved-notes`}>{ru ? "Заметки аналитика" : "Analyst notes"}</a></li>}
      {document.monitorAlert && <li><a className="link inline-flex min-h-11 items-center" href={href(`/inbox?signal=${document.monitorAlert.id}`, lang)}>{ru ? "Связанный сигнал радара" : "Linked radar signal"}</a></li>}
    </ul>}
    {items.length > 0 || transfers.length > 0 ? <>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
        <Field label={ru ? "Адрес, хеш или номер доказательства" : "Address, hash or evidence reference"}>
          <Input type="search" className="w-full" value={search} maxLength={130} autoComplete="off" spellCheck={false} onChange={event => {
            setSearch(event.target.value);
            setLimit(pageSize);
          }} />
        </Field>
        <Field label={ru ? "Сеть" : "Network"}>
          <Select className="w-full" value={chain} onChange={event => {
            setChain(event.target.value as typeof chain);
            setLimit(pageSize);
          }}>
            <option value="all">{ru ? "Все сети" : "All networks"}</option>
            <option value="tron">TRON</option>
            <option value="bitcoin">Bitcoin</option>
          </Select>
        </Field>
      </div>
      {visibleItems.length > 0 && <ul className="divide-y divide-rule border-y border-rule">
        {visibleItems.map(entry => {
          const anchor = caseEvidenceAnchor(entry.reference);
          const snapshot = entry.type === "attached_check" ? snapshots.get(entry.id) : undefined;
          const report = entry.type === "deep_check" ? document.deepChecks?.find(report => report.id === entry.id) : undefined;
          const signal = entry.type === "signal" ? document.signals?.find(item => item.id === entry.id) : undefined;
          const assessment = snapshot?.graph.assessments?.find(item => item.address === snapshot.address && item.chain === snapshot.chain);
          const quality = report ? savedQuality(report) : assessment?.quality ?? { complete: assessment?.complete };
          return <li id={anchor} key={entry.reference} className="min-w-0 scroll-mt-24 space-y-1 py-3 target:bg-surface-2">
            <p className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
              <a className="link" href={`${base}#${anchor}`} aria-label={ru ? `Ссылка на ${entry.reference}` : `Link to ${entry.reference}`}>{entry.reference}</a>
              {conversation && focus?.id === anchor && <Link className="link order-last ml-auto" href={conversation}>{backToConversation}</Link>}
              <span>{evidenceKindLabels[entry.type][lang]} · {chainLabel(entry.chain)}</span>
            </p>
            {entry.address && <p className="break-all font-mono text-xs">{entry.address}{entry.destination && ` → ${entry.destination}`}</p>}
            <p className="text-xs text-ink-soft">{fmtDateTime(entry.at, lang, true)} UTC</p>
            {(report || snapshot) && <div className="text-sm"><Disclosure summary={ru ? "Охват и сверка" : "Coverage and reconciliation"}>
              <ul>{qualityLines(quality, entry.chain, document.receiptReviews?.find(review => review.runId === entry.id), lang,
                document.tronReceipts?.filter(r => r.runId === entry.id).length).map(line => <li key={line}>{line}</li>)}</ul>
            </Disclosure></div>}
            {entry.type === "run" ? <RunEvidenceLine run={runs.get(entry.id)} lang={lang} />
              : snapshot ? <AttachedEvidence snapshot={snapshot} lang={lang} />
              : signal ? <SignalEvidence signal={signal} lang={lang} />
              : <a className="link inline-flex min-h-11 items-center text-sm" href={`${base}#${entry.type === "deep_check" ? `deep-check-${entry.id}` : casePathAnchor(entry.id)}`}>
                {entry.type === "deep_check" ? (ru ? "Открыть проверку" : "Open check") : (ru ? "Открыть путь" : "Open path")}
              </a>}
          </li>;
        })}
      </ul>}
      {visibleTransfers.length > 0 && <section aria-labelledby="case-evidence-transfers">
        <h4 id="case-evidence-transfers" className="font-semibold">{ru ? "Переводы на связях" : "Transfers on graph connections"}</h4>
        <ul className="mt-1 divide-y divide-rule"><TransferRows transfers={visibleTransfers.slice(0, limit)} lang={lang} /></ul>
        {visibleTransfers.length > limit && <Button variant="quiet" size="sm" className="mt-2" onClick={() => setLimit(limit + pageSize)}>
          {ru ? "Показать ещё переводы" : "Show more transfers"}
        </Button>}
      </section>}
      {!visibleItems.length && !visibleTransfers.length && <p role="status" className="text-sm text-ink-soft">{ru ? "Совпадений в этой версии нет." : "No matches in this version."}</p>}
    </> : <p className="text-sm text-ink-soft">{ru ? "В этой версии пока нет проверок, путей или переводов." : "This version has no checks, paths or transfers yet."}</p>}
  </section>;
}

/** A signal the case cites by its number and sum: its facts as text, the sum, and its task in «Входящие». */
function SignalEvidence({ signal, lang }: { signal: CaseSignal; lang: Lang }) {
  const ru = lang === "ru";
  const envelope = caseSignalEnvelope(signal);
  return <div className="space-y-1 text-sm">
    <p>{signalHeading(envelope, lang)}</p>
    {envelope && <ul>{signalLines(envelope, lang).map((line, index) => <li key={index} className="break-words">{line}</li>)}</ul>}
    <p className="break-all font-mono text-xs text-ink-soft" translate="no">SHA-256 {signal.sha256}</p>
    <a className="link inline-flex min-h-11 items-center" href={href(`/inbox?signal=${signal.id}`, lang)}>{ru ? "Задача сигнала" : "The signal's task"}</a>
  </div>;
}

/** A scheme run the version cites: the fields of the export list and the way to the run itself (D1a). */
function RunEvidenceLine({ run, lang }: { run?: RunEvidence; lang: Lang }) {
  if (!run) return null;
  const ru = lang === "ru";
  return <div className="space-y-1 text-sm">
    <p>{run.scheme.name} · {ru ? "версия" : "version"} {run.scheme.n}{run.scheme.approval === "self" && ` · ${APPROVAL_LABEL[lang]}`}</p>
    <p className="text-ink-soft">{run.outcome === null ? RUN_STATE_LABELS[run.state][lang] : `${ru ? "Итог" : "Outcome"}: ${run.outcome} (${POLICY_LABEL[lang]})`}
      {" · "}{QUALITY_LABELS[run.quality][lang]}</p>
    <Link className="link inline-flex min-h-11 items-center" href={href(`/runs/${run.id}`, lang)}>{ru ? "Открыть запуск" : "Open run"}</Link>
  </div>;
}

function AttachedEvidence({ snapshot, lang }: { snapshot: CaseSnapshot; lang: Lang }) {
  const ru = lang === "ru";
  const [opened, setOpened] = useState(false);
  const transfers = useMemo(() => opened ? caseEvidenceTransfers(snapshot.graph) : [], [opened, snapshot.graph]);
  const [limit, setLimit] = useState(pageSize);
  return <details className="text-sm" onToggle={event => setOpened(event.currentTarget.open)}>
    <summary className="link flex min-h-11 cursor-pointer items-center">{ru ? "Переводы из этого отчёта" : "Transfers from this report"}</summary>
    {opened && <div className="mt-2 border-l border-rule pl-3">
      <p className="break-all font-mono text-xs text-ink-soft">{snapshot.id}</p>
      {transfers.length ? <ul className="divide-y divide-rule"><TransferRows transfers={transfers.slice(0, limit)} lang={lang} /></ul>
        : <p className="mt-1 text-xs text-ink-soft">{ru ? "В этом отчёте нет переводов с хешем." : "This report has no transfers with a hash."}</p>}
      {transfers.length > limit && <Button variant="quiet" size="sm" onClick={() => setLimit(limit + pageSize)}>
        {ru ? "Ещё переводы из отчёта" : "More transfers from this report"}
      </Button>}
    </div>}
  </details>;
}

function TransferRows({ transfers, lang }: { transfers: CaseTransfer[]; lang: Lang }) {
  return transfers.map(tx => <li key={`${tx.edgeId}:${tx.txId}`} className="space-y-1 py-2 text-sm">
    <p className="break-all font-mono text-xs">{tx.from} → {tx.to}</p>
    <p className="text-xs text-ink-soft">{tx.amount.toLocaleString(lang, { maximumFractionDigits: tx.asset === "BTC" ? 8 : 6 })} {tx.asset}
      {tx.timestamp ? ` · ${fmtDateTime(new Date(tx.timestamp).toISOString(), lang, true)} UTC` : ""}</p>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <a className="link inline-flex min-h-11 min-w-0 items-center break-all font-mono text-xs" href={transactionUrl(tx)} target="_blank" rel="noreferrer">{tx.txId}</a>
      <AnalyzeTransactionLink lang={lang} chain={tx.asset === "BTC" ? "bitcoin" : "tron"} txId={tx.txId} />
    </div>
  </li>);
}
