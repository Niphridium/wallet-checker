/* What the pages and the server say about schemes, versions and runs (02-decisions.md «Состояния»; ADR-013). Types and
   words only: the pages and the routes share them. */
import type { Lang } from "@/lib/i18n";
import type { RunPlan } from "./interpret";
import { FLOW_LIMITS, type FlowDoc } from "./schema";

export type VersionState = "requested" | "live" | "rejected" | "retired" | "archived";
/** What the server checked at the request (`flow_versions.gates`). */
export type Gates = { checkedAt: string; problems: number; tests: string[] };
export type VersionRecord = {
  n: number; sha256: string; state: VersionState; approval: "self" | null; gates: Gates; lists: string[];
  requestedAt: string; decidedAt: string | null; note: string | null; retiredAt: string | null; bytes: number; intact: boolean;
};
export type FlowRecord = {
  id: string; name: string; rev: number; draft: string; archived: boolean; createdAt: string; updatedAt: string; versions: VersionRecord[];
};
export type FlowListItem = {
  id: string; name: string; rev: number; archived: boolean; updatedAt: string;
  live: { n: number; sha256: string; decidedAt: string } | null; requested: number | null; versions: number;
};

export type RunState = RunPlan["state"];
export type RunListItem = {
  run: string; flowId: string; flowName: string; n: number; state: RunState; outcome: string | null;
  quality: "complete" | "partial"; subject: string | null; createdAt: string;
};
/** The text of segment 0 of a manual run, as `flow_commit_segment` stores it. */
export type SegmentBody = {
  v: 1; run: string; seg: 0; key: string; prev: null;
  flow: { id: string; n: number; sha256: string };
  input: { report: { id: string; chain: "tron" | "bitcoin"; address: string }; subject: string; sha256: string | null };
  at: { started: string; finished: string };
  state: RunState; outcome: string | null; quality: "complete" | "partial"; fault: RunPlan["fault"];
  path: readonly string[]; trace: RunPlan["trace"];
  /** The rows of the rule tables that fired, as `step:row`. */
  rows: string[];
  doc: RunPlan["doc"]; fields: RunPlan["fields"];
};
/** A list entry a run named, as the owner's own page shows it; never stored in a run or an export (C-33). */
export type NamedEntry = { entryId: string; listName: string | null; addedAt: string; validUntil: string | null };
export type RunView = {
  run: string; sha256: string; intact: boolean; journal: { seq: number; sha256: string } | null;
  /** `body`: the text of the version, for the names of its steps; null when it no longer gives its sum. */
  flow: { id: string; name: string; n: number; sha256: string; state: VersionState; approval: "self" | null; intact: boolean; body: string | null };
  segments: { seg: number; sha256: string; prev: string | null; createdAt: string; intact: boolean; body: SegmentBody | null }[];
  entries: NamedEntry[];
};

/** Most a draft or a request body may carry: the text of a version and room for the rest. */
export const SAVE_BODY_BYTES = 300 * 1024;
export const DRAFT_BYTES = FLOW_LIMITS.textBytes;

export const VERSION_STATE_LABELS: Record<VersionState, Record<Lang, string>> = {
  requested: { ru: "Ждёт одобрения", en: "Awaiting approval" },
  live: { ru: "Работает", en: "Live" },
  rejected: { ru: "Отклонена", en: "Rejected" },
  retired: { ru: "Снята с работы", en: "Taken offline" },
  archived: { ru: "В архиве", en: "Archived" },
};
export const RUN_STATE_LABELS: Record<RunState, Record<Lang, string>> = {
  succeeded: { ru: "Решение принято", en: "Decided" },
  failed: { ru: "Остановлен", en: "Stopped" },
  limit: { ru: "Превышен предел", en: "Limit reached" },
};
export const QUALITY_LABELS: Record<"complete" | "partial", Record<Lang, string>> = {
  complete: { ru: "данные полные", en: "complete data" },
  partial: { ru: "данные неполные", en: "partial data" },
};
/** The outcome of a scheme is the owner's own policy, never the public score (C-25). */
export const POLICY_LABEL: Record<Lang, string> = { ru: "ваша политика", en: "your policy" };

/** Names of the personal lists a scheme reads: the literal `list` of each list.contains call (C-41). */
export function listNames(doc: FlowDoc): string[] {
  const names = new Set<string>();
  for (const step of doc.steps) {
    if (step.type !== "lookup") continue;
    for (const call of step.config.calls) {
      const list = call.args.list;
      if (call.lookup === "list.contains" && list && typeof list === "object" && "lit" in list && typeof list.lit === "string") names.add(list.lit.trim());
    }
  }
  return [...names].sort();
}

/** The list entries a segment names: the `entryId` of each list.contains answer that was read (C-33 allows the id). */
export function namedEntryIds(body: SegmentBody): string[] {
  const ids = new Set<string>();
  for (const entry of body.trace) {
    for (const read of entry.read ?? []) {
      const answer: unknown = read.ok && read.lookup === "list.contains" ? body.doc[read.as] : null;
      const entry = answer && typeof answer === "object" && !Array.isArray(answer) ? (answer as { entryId?: unknown }).entryId : null;
      if (typeof entry === "string") ids.add(entry);
    }
  }
  return [...ids];
}

/** The rows of the rule tables that fired in a run, as `step:row`, in the order of the path. */
export function firedRows(doc: FlowDoc, trace: RunPlan["trace"]): string[] {
  const tables = new Set(doc.steps.filter(step => step.type === "rules").map(step => step.id));
  return trace.flatMap(entry => tables.has(entry.s) ? (entry.hit ?? []).map(row => `${entry.s}:${row}`) : []);
}

/** A file of a scheme: the bare document, or the export wrapper `{flow, release}` whose `flow` is the document. */
export function importedDraft(text: string): { name: string; draft: string } | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const record = (item: unknown): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item);
  if (!record(value)) return null;
  const doc = record(value.flow) && record(value.release) ? value.flow : value;
  const name = typeof doc.name === "string" ? doc.name.trim() : "";
  if (!name || name.length > 120 || /[\u0000-\u001f]/.test(name)) return null;
  return { name, draft: doc === value ? text : JSON.stringify(doc, null, 2) + "\n" };
}
