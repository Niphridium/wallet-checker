import "server-only";
import { storageClient } from "@/lib/storage/server";
import type { FlowListItem, FlowRecord, Gates, NamedEntry, RunListItem, VersionState } from "./model";

/*
 * The schemes, versions and runs of the owner (20261217040000_relay_flows.sql). Every read and write is one SQL function
 * with the owner first; the site names no table of the engine. A function that changes something writes its journal row
 * in the same transaction. A database refusal is thrown with its code for ownerRoute to answer.
 */
async function answer<T>(call: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await call;
  if (error) throw error;
  return data as T;
}
const db = () => storageClient();

type State<Name extends string, Extra = object> = { state: Name } & Extra;
export type Version = {
  flowId: string; name: string; n: number; sha256: string; state: VersionState; approval: "self" | null; lists: string[];
  decidedAt: string | null; intact: boolean; body: string | null;
};
export type RunRead = {
  run: string; sha256: string; intact: boolean; journal: { seq: number; sha256: string } | null;
  flow: { id: string; name: string; n: number; sha256: string; state: VersionState; approval: "self" | null; intact: boolean; body: string | null };
  segments: { seg: number; sha256: string; prev: string | null; body: string; createdAt: string; intact: boolean }[];
};
export type Committed = State<"saved" | "exists", { run: string; seg: number; sha256: string }>
  | State<"not_found" | "not_live" | "mismatch"> | State<"invalid", { reason: string }>;

export const flowList = (owner: string) => answer<FlowListItem[]>(db().rpc("flow_list", { p_owner: owner }));
export const flowRead = (owner: string, flow: string) => answer<FlowRecord | null>(db().rpc("flow_read", { p_owner: owner, p_flow: flow }));
/** One version, or the live one when `n` is null; its text only while it gives its sum. */
export const flowVersion = (owner: string, flow: string, n: number | null) =>
  answer<Version | null>(db().rpc("flow_version", { p_owner: owner, p_flow: flow, p_n: n }));
export const flowCreate = (owner: string, name: string, draft: string) =>
  answer<State<"saved", { id: string; rev: number }> | State<"name_taken" | "limit">>(db().rpc("flow_create", { p_owner: owner, p_name: name, p_draft: draft }));
export const flowSave = (owner: string, flow: string, rev: number, name: string, draft: string) =>
  answer<State<"saved", { rev: number }> | State<"conflict", { rev: number }> | State<"not_found" | "archived" | "name_taken">>(db().rpc("flow_save_draft",
    { p_owner: owner, p_flow: flow, p_rev: rev, p_name: name, p_draft: draft }));
export const flowRequest = (owner: string, flow: string, rev: number, gates: Gates, lists: string[]) =>
  answer<State<"requested", { n: number; sha256: string }> | State<"list_missing", { names: string[] }> | State<"conflict", { rev: number }>
    | State<"not_found" | "archived" | "pending" | "limit">>(db().rpc("flow_request_release",
    { p_owner: owner, p_flow: flow, p_rev: rev, p_gates: gates, p_lists: lists }));
export const flowDecide = (owner: string, flow: string, n: number, decision: "approve" | "reject", note: string | null) =>
  answer<State<"live", { n: number; approval: "self"; replaced?: number }> | State<"rejected", { n: number }>
    | State<"not_requested", { current: VersionState }> | State<"not_found" | "list_missing">>(db().rpc("flow_decide",
    { p_owner: owner, p_flow: flow, p_n: n, p_decision: decision, p_note: note }));
export const flowTakeOffline = (owner: string, flow: string, reason: string) =>
  answer<State<"retired", { n: number }> | State<"not_live" | "not_found">>(db().rpc("flow_take_offline", { p_owner: owner, p_flow: flow, p_reason: reason }));
export const flowArchive = (owner: string, flow: string) =>
  answer<State<"archived", { versions: number }> | State<"not_found" | "live" | "pending">>(db().rpc("flow_archive", { p_owner: owner, p_flow: flow }));
/**
 * The journal row of one export, written after the file is built (C-23, as log_case_export): `ok` and a 'flow.export'
 * row with the file's sum while the version's text gives its stored sum; otherwise `mismatch` and an 'evidence.mismatch'
 * row, and the file is not given out. `file` is null when the text was not built into a file because it lost its sum.
 */
export const flowLogExport = (owner: string, flow: string, n: number, file: { fileSha256: string } | null) =>
  answer<State<"ok" | "mismatch", { n: number; sha256: string }> | State<"not_found">>(db().rpc("flow_log_export",
    { p_owner: owner, p_flow: flow, p_n: n, p_files: file }));

export const commitSegment = (owner: string, run: string, flow: string, n: number, body: string) =>
  answer<Committed>(db().rpc("flow_commit_segment", { p_owner: owner, p_run: run, p_seg: 0, p_flow: flow, p_n: n, p_body: body }));
export const runRead = (owner: string, run: string, withVersion = false) =>
  answer<RunRead | null>(db().rpc("flow_run_read", { p_owner: owner, p_run: run, p_with_version: withVersion }));
export const runList = (owner: string, flow: string | null, before: string | null) =>
  answer<RunListItem[]>(db().rpc("flow_run_list", { p_owner: owner, p_flow: flow, p_before: before, p_limit: 50 }));

/** What a run starts from: one saved report of the owner, with its stored sum and what report.summary answers. */
export type ReportRead = {
  id: string; chain: "tron" | "bitcoin"; address: string; sha256: string | null;
  score: string | null; verdict: string | null; level: string | null; flagCodes: string[]; highFlags: number; counterparties: number | null;
  coverage: "complete" | "partial"; generatedAt: string | null;
};
export const reportRead = (owner: string, report: string) => answer<ReportRead | null>(db().rpc("flow_report", { p_owner: owner, p_report: report }));
export const listContains = (owner: string, lists: string[] | null, name: string, chain: string, address: string) =>
  answer<{ hit: boolean; listId: string; entryId?: string } | null>(db().rpc("flow_list_contains",
    { p_owner: owner, p_lists: lists, p_name: name, p_chain: chain, p_address: address }));
export const subjectHistory = (owner: string, chain: string, address: string) =>
  answer<{ openCaseId?: string; closedCases: number; lastDisposition?: string }>(db().rpc("flow_subject_history", { p_owner: owner, p_chain: chain, p_address: address }));
/** The list entries a run named, for the owner's own run page only: never stored in a run or an export (C-33). */
export const namedEntries = (owner: string, entries: string[]) =>
  entries.length ? answer<NamedEntry[]>(db().rpc("flow_named_entries", { p_owner: owner, p_entries: entries })) : Promise.resolve([]);
