"use client";

import { useState } from "react";
import type { TransferDecision } from "@/lib/cases/model";
import { caseVersionPath } from "@/lib/cases/assistant-location";
import { href, fmtDateTime, type Lang } from "@/lib/i18n";
import { formatTransactionAmount } from "@/lib/transactions/model";

export type TransferDecisionInput = Pick<TransferDecision, "txId" | "eventIndex" | "mode" | "note">;

export function TransferDecisionForm({ txId, eventIndex, lang, decision, onSave, disabled }: {
  txId: string; eventIndex: number; lang: Lang; decision?: TransferDecision;
  onSave?: (input: TransferDecisionInput) => Promise<void>; disabled: boolean;
}) {
  const ru = lang === "ru";
  const [note, setNote] = useState("");
  const [mode, setMode] = useState<TransferDecision["mode"]>("verify");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  return <div className="mt-3 space-y-2">
    {decision && <div className="rounded-lg border border-rule p-3" role="status">
      <strong>{decision.match ? (ru ? "Квитанция подтверждает перевод" : "Transfer matched the receipt") : (ru ? "Требует проверки" : "Follow-up needed")}</strong>
      {decision.match && <p className="break-all">{formatTransactionAmount(decision.match.observation.amountUnits, "USDT", lang)} · {ru ? "блок" : "block"} {decision.match.block}<br/>{decision.match.observation.from} → {decision.match.observation.to}</p>}
      <p className="whitespace-pre-wrap break-words">{decision.note}</p>
      <p className="text-xs text-ink-soft">{ru ? "Версия" : "Version"} {decision.version} {decision.sourceCaseId && <a className="text-brand underline" href={href(caseVersionPath(decision.sourceCaseId, decision.version), lang)}>{ru ? "Открыть исходный кейс" : "Open source case"}</a>} · {fmtDateTime(decision.savedAt, lang, true)} UTC</p>
    </div>}
    {onSave && <form className="grid gap-2" onSubmit={async e => {
      e.preventDefault();
      if (disabled || pending || !note.trim()) return;
      setPending(true);
      setError("");
      try { await onSave({ txId, eventIndex, mode, note: note.trim() }); setNote(""); }
      catch (failure) { setError(failure instanceof Error ? failure.message : ru ? "Не удалось сохранить решение." : "Could not save the decision."); }
      finally { setPending(false); }
    }}>
      <label>{ru ? "Решение аналитика" : "Analyst decision"}
        <select className="ml-2 rounded border border-rule bg-surface p-1" value={mode} onChange={e => setMode(e.target.value as TransferDecision["mode"])}>
          <option value="verify">{ru ? "Сверить с квитанцией" : "Match against receipt"}</option>
          <option value="follow_up">{ru ? "Оставить на проверке" : "Flag for follow-up"}</option>
        </select></label>
      <label>{ru ? "Обоснование" : "Reason"}<textarea className="mt-1 block w-full rounded border border-rule bg-transparent p-2" required maxLength={1000} value={note} onChange={e => setNote(e.target.value)} disabled={pending}/></label>
      <button type="submit" className="justify-self-start rounded border border-rule px-3 py-2 disabled:opacity-50" disabled={disabled || pending || !note.trim()}>{pending ? (ru ? "Сохраняем…" : "Saving…") : (ru ? "Сохранить решение в кейсе" : "Save decision to case")}</button>
      {error && <p role="alert" className="text-warn-text">{error}</p>}
    </form>}
  </div>;
}
