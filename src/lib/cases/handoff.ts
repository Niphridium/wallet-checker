import { fmtDateTime, type Lang } from "@/lib/i18n";
import { flagText } from "@/lib/i18n/report";
import { transactionUrl } from "@/lib/risk/evidence";
import { conclusionEvidenceUrl } from "./conclusion";
import type { ReviewPacket } from "./review";
import { formatEvidenceAmount } from "./evidence";

export const handoffFormats = ["json", "md", "pdf"] as const;
export type HandoffFormat = typeof handoffFormats[number];

export function buildCaseHandoff(caseId: string, packet: ReviewPacket) {
  const { review, title, evidence, evidenceVersion, conclusion } = packet;
  if (review.status !== "approved" || !review.decided_at || !review.decision_note) return null;
  return {
    schemaVersion: 1, kind: "internal_case_handoff_draft" as const,
    caseId, title, conclusion, evidenceVersion, evidence,
    approval: { id: review.id, version: review.case_version, decidedAt: review.decided_at,
      note: review.decision_note, accessRevokedAt: review.revoked_at },
  };
}

export type CaseHandoff = NonNullable<ReturnType<typeof buildCaseHandoff>>;
export const handoffFilename = (id: string, version: number, format: HandoffFormat) => `wallet-case-${id}-v${version}-handoff.${format}`;

const labels = {
  ru: { title: "Черновик внутренней передачи", version: "Одобренная версия", evidenceVersion: "Версия доказательств",
    evidence: "Наблюдения и доказательства", conclusion: "Вывод аналитика", approval: "Одобрение рецензента",
    redacted: "Доступ рецензента отозван", partial: "Проверка частичная", unknown: "Недостаточно данных для оценки",
    shown: "Переводов в черновике", source: "Открыть источник", noTransfers: "В этом источнике нет сохранённых переводов с хешем",
    attached_check: "Прикреплённая проверка", deep_check: "Глубокая проверка", path_saved: "Сохранённый путь" },
  en: { title: "Internal handoff draft", version: "Approved version", evidenceVersion: "Evidence version",
    evidence: "Observations and evidence", conclusion: "Analyst conclusion", approval: "Reviewer approval",
    redacted: "Reviewer access revoked", partial: "Partial check", unknown: "Insufficient data for a score",
    shown: "Transfers included", source: "Open source", noTransfers: "This source has no saved transfers with a transaction hash",
    attached_check: "Attached check", deep_check: "Deep check", path_saved: "Saved path" },
};

export function handoffPresentation(draft: CaseHandoff, lang: Lang) {
  const copy = labels[lang];
  const utc = (date: string) => `${fmtDateTime(date, lang, true)} UTC`;
  return {
    copy,
    version: `${copy.version} ${draft.approval.version} · ${copy.evidenceVersion} ${draft.evidenceVersion}`,
    approvedAt: utc(draft.approval.decidedAt),
    accessRevoked: draft.approval.accessRevokedAt ? `${copy.redacted} · ${utc(draft.approval.accessRevokedAt)}` : undefined,
    evidence: draft.evidence.map(item => ({
      reference: item.reference,
      title: `${item.reference} · ${copy[item.type]} · ${item.chain === "tron" ? "TRON" : "BTC"}`,
      addresses: [item.address, item.destination].filter(Boolean).join(" → "),
      sourceId: item.id,
      at: utc(item.at),
      url: conclusionEvidenceUrl(draft.caseId, draft.evidenceVersion, item.reference, lang),
      risk: item.risk && [
        item.risk.score === null ? copy.unknown : `${item.risk.score}/100`,
        !item.risk.complete && copy.partial,
        ...item.risk.flags.map(value => flagText(value, lang, item.chain).title),
      ].filter(Boolean).join(" · "),
      coverage: item.transferCount === 0 ? copy.noTransfers : `${copy.shown} ${item.transfers.length} / ${item.transferCount}`,
      transfers: item.transfers.map(tx => ({
        key: `${tx.edgeId}:${tx.txId}`, hash: tx.txId, url: transactionUrl(tx), addresses: `${tx.from} → ${tx.to}`,
        amount: formatEvidenceAmount(tx, lang),
        at: tx.timestamp ? utc(new Date(tx.timestamp).toISOString()) : undefined,
      })),
    })),
  };
}

const quoted = (text: string) => text.replace(/[\\`*_[\](){}<>#|&!~]/g, "\\$&").split(/\r?\n/).map(line => `> ${line}`).join("\n");

export function handoffMarkdown(draft: CaseHandoff, lang: Lang) {
  const data = handoffPresentation(draft, lang);
  const { copy } = data;
  return [
    `# ${copy.title}`, "", quoted(draft.title), "", data.version, "", draft.caseId, "",
    `## ${copy.evidence}`, "",
    ...data.evidence.flatMap(item => [
      `### ${item.title}`, "", item.addresses, "", `${item.at} · ${item.sourceId}`, "",
      `[${copy.source}](${item.url})`, "", ...(item.risk ? [quoted(item.risk), ""] : []), item.coverage, "",
      ...item.transfers.map(tx => `- ${tx.addresses} · ${tx.amount}${tx.at ? ` · ${tx.at}` : ""} · [${tx.hash}](${tx.url})`), "",
    ]),
    `## ${copy.conclusion}`, "", quoted(draft.conclusion), "",
    `## ${copy.approval}`, "", `${data.approvedAt} · ${draft.approval.id}`, "",
    quoted(draft.approval.note), "", ...(data.accessRevoked ? [data.accessRevoked, ""] : []),
  ].join("\n");
}
