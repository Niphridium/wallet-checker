/* Named queries (02-decisions.md «Именованные запросы»; C-07, C-33, C-41). A scheme names a query and passes arguments;
   it cannot name a table, a column or a filter. Each query has a closed list of arguments and of result fields, and a
   result over 2 KB or with any other field is refused. This file is pure: the readers that call the database live on
   the server and are handed to the interpreter as its one port. */
import { Decimal } from "./decimal";
import { FLOW_LIMITS, isRecord, isUuid, isWalletAddress, isWalletSubject, own } from "./schema";

export type FieldType = "num" | "str" | "bool" | "list";
/** `listName` must be written in the scheme as a literal, so a release can pin the list it reads (C-41). */
export type ArgKind = "uuid" | "wallet" | "subject" | "listName";
type Spec = { readonly args: Readonly<Record<string, ArgKind>>; readonly fields: Readonly<Record<string, FieldType>> };

export const LOOKUPS = {
  /** One saved report of the owner; `sha256` is the stored digest of the report. */
  "report.summary": {
    args: { id: "uuid" },
    fields: { score: "num", verdict: "str", level: "str", flagCodes: "list", highFlags: "num", counterparties: "num", coverage: "str", generatedAt: "str", sha256: "str" },
  },
  /** A personal list of wallet addresses, valid entries only: whether it matched, and which list and entry. Nothing else (C-33). */
  "list.contains": {
    args: { list: "listName", value: "wallet" },
    fields: { hit: "bool", listId: "str", entryId: "str" },
  },
  /**
   * Cases about the subject: whether one is open, how many are closed and the code of the last close. Never an id or a
   * time of another case: the answer stays in the run's text, which a case package carries (D1a review, F1).
   */
  "subject.history": {
    args: { subject: "subject" },
    fields: { openCase: "bool", closedCases: "num", lastDisposition: "str" },
  },
} as const satisfies Record<string, Spec>;

export type LookupName = keyof typeof LOOKUPS;
export const isLookupName = (name: string): name is LookupName => own(LOOKUPS, name);
export type LookupArgs = Readonly<Record<string, string>>;
export type LookupCode = "bad_args" | "not_wallet_address" | "bad_result";

/** The name of a personal list as the owner wrote it. */
export function isListName(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.trim().length === 0 || value.length > 80) return false;
  for (let at = 0; at < value.length; at += 1) if (value.charCodeAt(at) < 32) return false;
  return true;
}

const ARG_CHECKS: Readonly<Record<ArgKind, (value: string) => boolean>> = {
  uuid: isUuid,
  wallet: isWalletAddress,
  subject: isWalletSubject,
  listName: isListName,
};

/** The arguments a query receives: exactly its own names, each of its kind. A list is asked only about a wallet address. */
export function lookupArgs(name: LookupName, args: Readonly<Record<string, unknown>>): { ok: true; args: LookupArgs } | { ok: false; code: LookupCode } {
  const spec: Spec = LOOKUPS[name];
  const wanted = Object.keys(spec.args);
  const given = Object.keys(args);
  if (given.length !== wanted.length || !wanted.every(key => own(args, key))) return { ok: false, code: "bad_args" };
  const checked: Record<string, string> = {};
  for (const key of wanted) {
    const value = args[key];
    const kind = spec.args[key];
    if (typeof value !== "string" || !ARG_CHECKS[kind](value)) return { ok: false, code: kind === "wallet" ? "not_wallet_address" : "bad_args" };
    checked[key] = value;
  }
  return { ok: true, args: checked };
}

function field(type: FieldType, raw: unknown): unknown {
  switch (type) {
    case "num":
      if (typeof raw === "number") return Number.isSafeInteger(raw) ? Decimal.fromInteger(raw) : undefined;
      return typeof raw === "string" ? Decimal.parse(raw) ?? undefined : undefined;
    case "str":
      return typeof raw === "string" && raw.length <= 200 ? raw : undefined;
    case "bool":
      return typeof raw === "boolean" ? raw : undefined;
    case "list":
      return Array.isArray(raw) && raw.length <= 100 && raw.every(item => typeof item === "string" && item.length <= 100) ? [...raw] : undefined;
  }
}

/** The answer of a query as typed values. Any field outside the list, a wrong type or over 2 KB refuses the whole answer. */
export function lookupResult(name: LookupName, raw: unknown): { ok: true; value: Readonly<Record<string, unknown>> } | { ok: false; code: LookupCode } {
  if (!isRecord(raw)) return { ok: false, code: "bad_result" };
  const fields: Readonly<Record<string, FieldType>> = LOOKUPS[name].fields;
  const value: Record<string, unknown> = {};
  for (const key of Object.keys(raw)) {
    if (!own(fields, key)) return { ok: false, code: "bad_result" };
    if (raw[key] === null) continue;
    const typed = field(fields[key], raw[key]);
    if (typed === undefined) return { ok: false, code: "bad_result" };
    value[key] = typed;
  }
  if (new TextEncoder().encode(JSON.stringify(value)).length > FLOW_LIMITS.lookupBytes) return { ok: false, code: "bad_result" };
  return { ok: true, value };
}
