"use client";

import { useRef, useState } from "react";
import { caseVersionPath } from "@/lib/cases/assistant-location";
import { href, fmtDateTime, type Lang } from "@/lib/i18n";
import { RECEIPT_BATCH_LIMIT, receiptStatusText, type ReceiptReview } from "@/lib/cases/receipt-review";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { Disclosure } from "@/components/ui/Disclosure";
import { Notice } from "@/components/ui/Notice";

type Props = {
  hashes: string[];
  lang: Lang;
  saved: string[];
  review?: ReceiptReview;
  submit?: (ids: string[], operation: string) => Promise<void>;
  disabled: boolean;
  errorText: (failure: unknown, ru: boolean) => string;
};

export function CaseReceiptBatch({ hashes, lang, saved, review, submit, disabled, errorText }: Props) {
  const ru = lang === "ru";
  const [selection, select] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const last = useRef<{ key: string; operation: string } | null>(null);
  const sending = useRef(false);
  const retry = review?.results.filter(r => (r.status === "unavailable" || r.status === "deferred") && !saved.includes(r.txId)).map(r => r.txId) ?? [];
  async function send(ids: string[]) {
    if (!submit || sending.current || disabled || !ids.length) return;
    sending.current = true;
    setError("");
    const key = ids.join(",");
    if (last.current?.key !== key) last.current = { key, operation: crypto.randomUUID() };
    try { await submit(ids, last.current.operation); }
    catch (failure) { setError(errorText(failure, ru)); }
    finally { sending.current = false; }
  }
  return <div className="space-y-2 border-t border-rule pt-2">
    {review && <div className="space-y-1">
      <p className="font-medium">{ru ? "Результаты сверки" : "Review results"} · {ru ? "версия" : "version"} {review.version} {review.sourceCaseId
        ? <a className="link" href={href(caseVersionPath(review.sourceCaseId, review.version), lang)}>{ru ? "Открыть исходный кейс" : "Open source case"}</a>
        : review.copied && (ru ? "из исходного кейса" : "from the source case")}</p>
      <p className="text-xs text-ink-soft">{fmtDateTime(review.checkedAt, lang)}</p>
      <ul>{review.results.map(r => <li key={r.txId} className="flex flex-wrap justify-between gap-x-3 border-b border-rule py-1">
        <code className="break-all text-xs">{r.txId}</code><span>{receiptStatusText[r.status][ru ? 0 : 1]}</span>
      </li>)}</ul>
      {submit && retry.length > 0 && <Button size="sm" disabled={disabled}
        onClick={() => void send(retry)}>{ru ? "Повторить недоступные и отложенные" : "Retry unavailable and deferred"} · {retry.length}</Button>}
    </div>}
    {submit && <Disclosure summary={ru ? "Сверить несколько транзакций" : "Check multiple transactions"}>
      <fieldset disabled={disabled} className="space-y-2">
        {hashes.length > 12 && <Input type="search" value={filter} onChange={e => setFilter(e.target.value)} aria-label={ru ? "Поиск по хешу" : "Search hash"}
          placeholder={ru ? "Поиск по хешу…" : "Search hash…"} spellCheck={false} autoComplete="off" className="w-full font-mono" />}
        <div className="max-h-48 overflow-auto">{hashes.filter(id => id.includes(filter.trim().toLowerCase())).map(id =>
          <label key={id} className="flex min-h-11 items-center gap-2 py-1">
            <input type="checkbox" checked={selection.includes(id)} disabled={!selection.includes(id) && selection.length >= RECEIPT_BATCH_LIMIT}
              onChange={e => select(e.target.checked ? [...selection, id] : selection.filter(hash => hash !== id))} />
            <span className="break-all font-mono text-xs">{id}</span>
            {saved.includes(id) && <span>{ru ? "Сверено" : "Verified"}</span>}
          </label>)}</div>
        <Button size="sm" disabled={!selection.length} onClick={() => void send(selection)}>
          {ru ? "Сверить выбранные" : "Check selected"} · {selection.length}/{RECEIPT_BATCH_LIMIT}
        </Button>
      </fieldset>
    </Disclosure>}
    {error && <Notice kind="error" live>{error}</Notice>}
  </div>;
}
