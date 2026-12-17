"use client";

import { useId, useState, type FormEvent } from "react";
import { answerCaseQuestion, caseQuestionKinds, isCaseTransactionHash, type CaseQuestion, type CaseQuestionKind, type TransferDirection } from "@/lib/cases/assistant";
import Link from "next/link";
import { assistantPath, caseVersionPath } from "@/lib/cases/assistant-location";
import { caseEvidenceAnchor } from "@/lib/cases/evidence";
import type { CaseView } from "@/lib/cases/model";
import { pathAsset, pathCriteriaText } from "@/lib/cases/paths";
import { fmtDateTime, getDict, href, type Lang } from "@/lib/i18n";
import { flagText, reportPresentation } from "@/lib/i18n/report";
import { transactionUrl } from "@/lib/risk/evidence";
import { chainLabel } from "@/lib/chains/chain";
import { Input, Select, Field } from "@/components/ui/Field";
import { Button } from "@/components/ui/Button";

export const questions: Record<CaseQuestionKind, Record<Lang, string>> = {
  overview: { ru: "Что есть в кейсе?", en: "What is in this case?" },
  risk: { ru: "Что повлияло на оценку риска?", en: "What contributed to the risk score?" },
  coverage: { ru: "Какие источники и период проверены?", en: "Which sources and time window were checked?" },
  transfer: { ru: "Какие переводы есть по адресу или хешу?", en: "Which transfers match this address or hash?" },
  path: { ru: "Есть ли путь между адресами?", en: "Is there a path between these addresses?" },
};
type Answer = NonNullable<ReturnType<typeof answerCaseQuestion>>;

export function CaseAssistant({ view, lang, standalone = false, threadId, onQuestion, saving }: { view: CaseView; lang: Lang; standalone?: boolean; threadId?: string; onQuestion?: (question: CaseQuestion) => void; saving?: boolean }) {
  const ru = lang === "ru";
  const listId = useId();
  const [kind, setKind] = useState<CaseQuestionKind>("overview");
  const [lookup, setLookup] = useState("");
  const [recipient, setRecipient] = useState("");
  const [direction, setDirection] = useState<TransferDirection>("all");
  const [answer, setAnswer] = useState<Answer>();
  const firstAddress = view.document.addresses[0]?.address ?? "";
  const value = lookup.trim();
  const ready = kind === "overview" || (value && (kind !== "path" || recipient.trim()));
  const base = href(caseVersionPath(view.item.id, view.version, threadId), lang);

  function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || saving) return;
    const question: CaseQuestion = kind === "overview" ? { kind }
      : kind === "transfer" ? { kind, lookup: value, direction }
      : kind === "path" ? { kind, from: value, to: recipient.trim() }
      : { kind, address: value };
    setAnswer(answerCaseQuestion(view.document, question));
    onQuestion?.(question);
  }

  return <section id="case-assistant" aria-labelledby="case-assistant-title" className="rounded-md border border-rule bg-surface min-w-0 scroll-mt-24 space-y-4 p-4 sm:p-5">
    <div>
      {!standalone && <Link className="link float-right inline-flex min-h-11 items-center text-sm" href={href(assistantPath({ id: view.item.id, version: view.version, thread: threadId }, view.item.archived), lang)}>
        {ru ? "Открыть помощника" : "Open assistant"}
      </Link>}
      <h3 id="case-assistant-title" className="text-lg font-semibold">{ru ? "Помощник по кейсу" : "Case assistant"}</h3>
      <p className="mt-1 text-sm text-ink-soft">{ru ? `Ответы по сохранённой версии ${view.version}` : `Answers from saved version ${view.version}`}</p>
    </div>
    {standalone && <p className="text-sm text-ink-soft">{ru ? "Заданные вопросы сохраняются в вашей личной истории этой версии." : "Questions are saved to your private history for this version."}</p>}
    <form className="space-y-3" onSubmit={ask}>
      <Field label={ru ? "Вопрос" : "Question"}>
        <Select className="w-full min-w-0" value={kind} onChange={event => {
          const next = event.target.value as CaseQuestionKind;
          setKind(next);
          setLookup(next === "transfer" || next === "overview" ? "" : firstAddress);
          setRecipient(""); setDirection("all"); setAnswer(undefined);
        }}>
          {caseQuestionKinds.map(option => <option key={option} value={option}>{questions[option][lang]}</option>)}
        </Select>
      </Field>
      {kind !== "overview" && <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="min-w-0"><Field label={kind === "path" ? (ru ? "Отправитель" : "Sender")
          : kind === "transfer" ? (ru ? "Адрес или хеш" : "Address or hash") : (ru ? "Адрес" : "Address")} required>
          <Input mono className="w-full min-w-0" list={listId} value={lookup} maxLength={100} spellCheck={false} autoComplete="off"
            onChange={event => { setLookup(event.target.value); setAnswer(undefined); }} />
        </Field></div>
        <datalist id={listId}>{view.document.addresses.map(address => <option key={address.address} value={address.address} />)}</datalist>
        {kind === "path" && <div className="min-w-0"><Field label={ru ? "Получатель" : "Recipient"} required>
          <Input mono className="w-full min-w-0" list={listId} value={recipient} maxLength={100} spellCheck={false} autoComplete="off"
            onChange={event => { setRecipient(event.target.value); setAnswer(undefined); }} />
        </Field></div>}
        {kind === "transfer" && !isCaseTransactionHash(value) && <div className="min-w-0"><Field label={ru ? "Направление" : "Direction"}>
          <Select className="w-full min-w-0" value={direction} onChange={event => { setDirection(event.target.value as TransferDirection); setAnswer(undefined); }}>
            <option value="all">{ru ? "Все" : "All"}</option>
            <option value="incoming">{ru ? "Входящие" : "Incoming"}</option>
            <option value="outgoing">{ru ? "Исходящие" : "Outgoing"}</option>
          </Select>
        </Field></div>}
      </div>}
      <Button type="submit" size="sm" disabled={!ready || saving}>
        {ru ? "Ответить по кейсу" : "Answer from case"}
      </Button>
    </form>
    <div aria-live="polite">
      {answer && <div className="rounded-md border border-rule bg-paper/40 p-3 text-sm">
        <AssistantAnswer answer={answer} base={base} lang={lang} />
      </div>}
    </div>
  </section>;
}

function Citations({ items, base, lang }: { items: readonly string[]; base: string; lang: Lang }) {
  if (!items.length) return null;
  return <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1" aria-label={lang === "ru" ? "Доказательства ответа" : "Answer citations"}>
    {items.map(ref => <li key={ref}><a className="link inline-flex min-h-11 items-center" href={`${base}#${caseEvidenceAnchor(ref)}`} onClick={event => {
      if (event.currentTarget.href === window.location.href) window.dispatchEvent(new HashChangeEvent("hashchange"));
    }}>{ref}</a></li>)}
  </ul>;
}

export function AssistantAnswer({ answer, base, lang }: { answer: Answer; base: string; lang: Lang }) {
  const ru = lang === "ru";
  const time = (timestamp: number | undefined) => timestamp ? ` · ${fmtDateTime(new Date(timestamp).toISOString(), lang, true)} UTC` : "";
  switch (answer.kind) {
    case "overview": return <div className="space-y-2">
      <p>{answer.networks.map(({ chain, count }) => `${chainLabel(chain)} · ${count}`).join(" / ")} {ru ? "адресов в кейсе" : "addresses in the case"}</p>
      <ul className="space-y-1">
        <li>{ru ? "Прикреплённые отчёты" : "Attached reports"} · {answer.snapshots}</li>
        <li>{ru ? "Глубокие проверки" : "Deep checks"} · {answer.checks}</li>
        <li>{ru ? "Проверки с неполным результатом" : "Checks with gaps"} · {answer.partialChecks}</li>
        <li>{ru ? "Сохранённые пути" : "Saved paths"} · {answer.paths}</li>
      </ul>
      <Citations items={answer.citations} base={base} lang={lang} />
      {answer.snapshots + answer.checks + answer.paths > answer.citations.length && <a className="link inline-flex min-h-11 items-center" href={`${base}#case-evidence`}>{ru ? "Все доказательства" : "All evidence"}</a>}
    </div>;
    case "coverage":
    case "risk": {
      const { report } = answer;
      if (!report) return <div className="space-y-1">
        <p className="break-all font-mono text-xs">{answer.address}</p>
        <p>{answer.citations.length
          ? (ru ? "В кейсе сохранён граф этой проверки. Для ответа о риске или покрытии нужен полный результат проверки." : "This case contains the graph from the check. Risk and coverage require a full check result.")
          : (ru ? "В этой версии нет сохранённого результата проверки для этого адреса." : "This version has no saved check result for this address.")}</p>
        <Citations items={answer.citations} base={base} lang={lang} />
      </div>;
      const display = reportPresentation(report, lang);
      return <div className="space-y-2">
        <p className="break-all font-mono text-xs">{display.network} · {report.address}</p>
        <p className="text-ink-soft">{fmtDateTime(report.generatedAt, lang, true)} UTC · {display.methodology}</p>
        {answer.kind === "risk" && <>
          <p className="font-medium">{display.score === null ? (ru ? "Для оценки недостаточно данных" : "Insufficient data for a score")
            : `${display.score}/100 · ${getDict(lang).level[report.level]}`}</p>
          {report.flags.length > 0 && <ul className="list-disc space-y-1 pl-5">
            {report.flags.map(flag => {
              const text = flagText(flag, lang, report.chain);
              return <li key={flag.code}>{text.title}{text.detail && <p className="text-ink-soft">{text.detail}</p>}</li>;
            })}
          </ul>}
        </>}
        <p className={display.partial ? "text-warn-text" : "text-ink-soft"}>{display.partial ?? display.coverageStatus}</p>
        {answer.kind === "coverage" && <>
          {display.sources.length > 0 && <ul className="space-y-1">
            {display.sources.map(source => <li key={source.id}>{source.label} · {source.text}</li>)}
          </ul>}
          <p>{display.historyWindow}</p>
          {display.limitedHistory && <p className="text-warn-text">{display.limitedHistory}</p>}
        </>}
        <Citations items={answer.citations} base={base} lang={lang} />
      </div>;
    }
    case "transfer": return <div className="space-y-2">
      <p>{answer.total ? (ru ? `Совпадения на связях графа · ${answer.total}` : `Matches on graph connections · ${answer.total}`)
        : (ru ? "В сохранённых связях этой версии совпадений нет." : "No matches in the saved graph connections of this version.")}</p>
      <ul className="divide-y divide-rule">
        {answer.rows.map(({ transfer: tx, citations }) => <li key={`${tx.edgeId}:${tx.txId}`} className="space-y-1 py-2">
          <p className="break-all font-mono text-xs">{tx.from} → {tx.to}</p>
          <p className="text-ink-soft">{tx.amount.toLocaleString(lang, { maximumFractionDigits: tx.asset === "BTC" ? 8 : 6 })} {tx.asset}{time(tx.timestamp)}</p>
          <a className="link inline-flex min-h-11 items-center break-all font-mono text-xs" href={transactionUrl(tx)} target="_blank" rel="noreferrer">{tx.txId}</a>
          <Citations items={citations} base={base} lang={lang} />
        </li>)}
      </ul>
      {answer.total > answer.rows.length && <a className="link inline-flex min-h-11 items-center" href={`${base}#case-evidence`}>{ru ? "Все переводы в доказательствах" : "All transfers in Evidence"}</a>}
    </div>;
    case "path": return <div className="space-y-2">
      <p>{answer.rows.length
        ? (answer.saved ? (ru ? `Сохранённые пути · ${answer.total}` : `Saved paths · ${answer.total}`)
          : (ru ? `Возможные пути по сохранённой истории · ${answer.total}` : `Candidate paths in saved history · ${answer.total}`))
        : answer.sameNetwork ? (ru ? "В сохранённой истории путь до двух переходов не найден." : "No path of up to two hops was found in the saved history.")
          : (ru ? "Для поиска нужны два разных адреса одной сети в кейсе." : "Path search needs two different case addresses on the same network.")}</p>
      {!answer.saved && answer.sameNetwork && answer.missing.length > 0 && <p className="text-warn-text">
        {ru ? "Для части адресов нет сохранённой истории глубокой проверки." : "Saved deep-check history is missing for some addresses."}
      </p>}
      {answer.rows.some(row => row.path.hops.length > 1) && <p className="text-ink-soft">
        {ru ? "Два перехода показывают последовательность переводов. Для вывода о происхождении средств нужна отдельная проверка."
          : "Two hops show a sequence of transfers. The origin of funds requires separate verification."}
      </p>}
      {answer.rows.map(({ path, citations }, index) => <div key={index} className="space-y-2 border-t border-rule pt-2">
        {path.criteria && <p>{pathCriteriaText(path.criteria, lang)}</p>}
        <ol className="list-decimal space-y-2 pl-5">
          {path.hops.map((hop, hopIndex) => <li key={hopIndex}>
            <p className="break-all font-mono text-xs">{hop.from} → {hop.to}</p>
            <p>{hop.amount.toLocaleString(lang, { maximumFractionDigits: path.chain === "bitcoin" ? 8 : 6 })} {path.criteria?.asset ?? pathAsset(path.chain)}{time(hop.timestamp)}</p>
            <a className="link inline-flex min-h-11 items-center break-all font-mono text-xs" href={transactionUrl({ asset: path.criteria?.asset ?? pathAsset(path.chain), txId: hop.txId })} target="_blank" rel="noreferrer">{hop.txId}</a>
          </li>)}
        </ol>
        <Citations items={citations} base={base} lang={lang} />
      </div>)}
    </div>;
  }
}
