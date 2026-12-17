"use client";

import { useState } from "react";
import type { TransferDecision } from "@/lib/cases/model";
import { caseVersionPath } from "@/lib/cases/assistant-location";
import { href, fmtDateTime, type Lang } from "@/lib/i18n";
import { formatTransactionAmount } from "@/lib/transactions/model";
import { Button } from "@/components/ui/Button";
import { Field, Select, Textarea } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";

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
    {decision && <div className="rounded-md border border-rule p-3" role="status">
      <strong>{decision.match ? (ru ? "Квитанция подтверждает перевод" : "Transfer matched the receipt") : (ru ? "Требует проверки" : "Follow-up needed")}</strong>
      {decision.match && <p className="break-all">{formatTransactionAmount(decision.match.observation.amountUnits, "USDT", lang)} · {ru ? "блок" : "block"} {decision.match.block}<br/>{decision.match.observation.from} → {decision.match.observation.to}</p>}
      <p className="whitespace-pre-wrap break-words">{decision.note}</p>
      <p className="text-xs text-ink-soft">{ru ? "Версия" : "Version"} {decision.version} {decision.sourceCaseId
        ? <a className="link" href={href(caseVersionPath(decision.sourceCaseId, decision.version), lang)}>{ru ? "Открыть исходный кейс" : "Open source case"}</a>
        : decision.copied && (ru ? "исходного кейса" : "of the source case")} · {fmtDateTime(decision.savedAt, lang, true)} UTC</p>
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
      <Field label={ru ? "Решение аналитика" : "Analyst decision"}>
        <Select className="w-full" value={mode} onChange={e => setMode(e.target.value as TransferDecision["mode"])}>
          <option value="verify">{ru ? "Сверить с квитанцией" : "Match against receipt"}</option>
          <option value="follow_up">{ru ? "Оставить на проверке" : "Flag for follow-up"}</option>
        </Select>
      </Field>
      <Field label={ru ? "Обоснование" : "Reason"} required><Textarea className="w-full" maxLength={1000} value={note} onChange={e => setNote(e.target.value)} disabled={pending} /></Field>
      <div><Button type="submit" size="sm" loading={pending} loadingLabel={ru ? "Сохраняем…" : "Saving…"} disabled={disabled || !note.trim()}>{ru ? "Сохранить решение в кейсе" : "Save decision to case"}</Button></div>
      {error && <Notice kind="error" live>{error}</Notice>}
    </form>}
  </div>;
}
