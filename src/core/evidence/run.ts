/* The evidence kind `run` (02-decisions.md «Доказательство run»; 00-security.md C-33), registered once here: what a case
   version keeps of a scheme run, the fields every export shows of it, and the proof file of a case package. A version
   keeps the run's number, the sum of its last segment, the wallet of its input and the fields of the export list: the
   name of the scheme, the number and sum of the version, the approval, the outcome code, the fired rows, the times and
   the quality. Never the values of queries, the working document, the answers of a form or the text of an instruction:
   those stay in the run, and only the package carries the exact texts, so a verifier without network can recompute
   every sum. */
import { APPROVAL_LABEL } from "@/core/codes";
import { evidenceKindLabels } from "@/lib/cases/evidence";
import type { GraphXlsxSheet } from "@/lib/risk/graph-xlsx";
import type { Lang } from "@/lib/i18n";
import type { Tone } from "@/lib/ui/palette";
import { untrustedText } from "@/shared/untrusted-text";

export type RunEnd = "succeeded" | "failed" | "limit";
export type RunQuality = "complete" | "partial";
export type RunEvidence = {
  kind: "run";
  id: string;
  /** The sum of the last segment: it covers the whole run. */
  sha256: string;
  addedAt: string;
  chain: "tron" | "bitcoin";
  address: string;
  scheme: { id: string; name: string; n: number; sha256: string; approval: "self" | null };
  state: RunEnd;
  outcome: string | null;
  quality: RunQuality;
  /** The rows of the rule tables that fired, as `step:row`. */
  rows: string[];
  startedAt: string;
  finishedAt: string;
};

/** Runs one case version may cite. */
export const RUN_EVIDENCE_LIMIT = 20;
/** The proof file of a case package: the texts of the segments and of the scheme versions. */
export const RUN_PROOF_FILE = "runs.json";
export type RunProof = {
  runs: { id: string; segments: { seg: number; sha256: string; prev: string | null; text: string }[] }[];
  versions: { flow: string; n: number; sha256: string; text: string }[];
};

export const RUN_EVIDENCE_LABEL: Record<Lang, string> = evidenceKindLabels.run;
export const RUN_STATE_LABELS: Record<RunEnd, Record<Lang, string>> = {
  succeeded: { ru: "Решение принято", en: "Decided" },
  failed: { ru: "Остановлен", en: "Stopped" },
  limit: { ru: "Превышен предел", en: "Limit reached" },
};
/** Решение принято — зелёный; остановлен и превышен предел — отрицательный итог, красный (docs/UI-RULES.ru.md). */
export const RUN_STATE_TONE: Record<RunEnd, Tone> = { succeeded: "done", failed: "negative", limit: "negative" };
export const QUALITY_LABELS: Record<RunQuality, Record<Lang, string>> = {
  complete: { ru: "данные полные", en: "complete data" },
  partial: { ru: "данные неполные", en: "partial data" },
};
/** Неполные данные — обратить внимание, жёлтый; полные — серый. */
export const QUALITY_TONE: Record<RunQuality, Tone> = { complete: "neutral", partial: "attention" };
/** The outcome of a scheme is the owner's own policy, never the public score (C-25). */
export const POLICY_LABEL: Record<Lang, string> = { ru: "ваша политика", en: "your policy" };

/** The runs a case version cites; a version saved before D1a has none. */
export function caseRuns(document: { evidence?: readonly RunEvidence[] }): RunEvidence[] {
  return (document.evidence ?? []).filter(item => item?.kind === "run");
}

/** The fields of a run in every export (the export list of 02-decisions.md): nothing a run read or computed on the way. */
export function runExport(item: RunEvidence) {
  return {
    id: item.id, sha256: item.sha256, addedAt: item.addedAt, chain: item.chain, address: item.address,
    scheme: item.scheme.name, version: item.scheme.n, versionSha256: item.scheme.sha256, approval: item.scheme.approval,
    state: item.state, outcome: item.outcome, quality: item.quality, rows: item.rows, startedAt: item.startedAt, finishedAt: item.finishedAt,
  };
}
export type RunExport = ReturnType<typeof runExport>;

/** One line of words for a run: the scheme and its version with the approval, the outcome of the policy and the quality. */
export function runSummary(run: RunExport, lang: Lang) {
  const approval = run.approval === "self" ? ` · ${APPROVAL_LABEL[lang]}` : "";
  const outcome = run.outcome === null ? RUN_STATE_LABELS[run.state][lang] : `${run.outcome} (${POLICY_LABEL[lang]})`;
  return `${run.scheme} · ${lang === "ru" ? "версия" : "version"} ${run.version}${approval} · ${outcome} · ${QUALITY_LABELS[run.quality][lang]}`;
}

/** The XLSX sheet of the runs a case version cites. The scheme name is a text cell, never a formula. */
export function runSheet(runs: readonly RunExport[], lang: Lang): GraphXlsxSheet | undefined {
  if (!runs.length) return undefined;
  const ru = lang === "ru";
  return {
    name: ru ? "Запуски схем" : "Scheme runs",
    headers: ru ? ["ID запуска", "Схема", "Версия", "Сумма версии", "Одобрение", "Итог", "Качество", "Сработавшие строки", "Начат UTC", "Закончен UTC", "Сумма запуска"]
      : ["Run ID", "Scheme", "Version", "Version SHA-256", "Approval", "Outcome", "Quality", "Fired rows", "Started UTC", "Finished UTC", "Run SHA-256"],
    rows: runs.map(run => [run.id, untrustedText(run.scheme, 120), run.version, run.versionSha256,
      run.approval === "self" ? APPROVAL_LABEL[lang] : null, run.outcome ?? RUN_STATE_LABELS[run.state][lang], QUALITY_LABELS[run.quality][lang],
      run.rows.join(", ") || null, run.startedAt, run.finishedAt, run.sha256]),
    widths: [40, 30, 9, 70, 20, 22, 18, 30, 26, 26, 70],
  };
}
