/* The scheme document, flowdoc v1 (02-decisions.md «Документ схемы», «Язык условий»; ADR-010, ADR-016; C-13, C-17, C-18).
   This zod schema is the one checker of the format. Keys __proto__, constructor and prototype are refused at any depth
   before zod sees the file. A file gives only a draft: it cannot carry a state, an owner, a version or an approval. */
import { z } from "@/lib/zod";
import { chainByFormat } from "@/lib/chains/address";
import { Decimal } from "./decimal";

/** Hard limits, constants and not settings (C-13). */
export const FLOW_LIMITS = {
  textBytes: 262_144,
  jsonDepth: 64,
  steps: 60,
  edges: 200,
  rows: 100,
  branches: 12,
  tests: 40,
  params: 50,
  calls: 5,
  callArgs: 5,
  sets: 10,
  resultFields: 20,
  args: 20,
  exprNodes: 200,
  exprDepth: 12,
  listItems: 1000,
  stringChars: 2000,
  refParts: 4,
  evalNodes: 20_000,
  runSteps: 200,
  segmentMs: 10_000,
  lookupBytes: 2048,
  /** Named queries one run may ask: a cycle through a lookup step would ask the database again on every pass (review F2). */
  lookupCalls: 20,
} as const;

const DENIED = new Set(["__proto__", "constructor", "prototype"]);
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const STEP_ID = /^[a-z][a-z0-9_]{0,23}$/;
const CODE = /^[a-z][a-z0-9_.]{0,59}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** Exits with a fixed meaning; a branch cannot take these names. */
const RESERVED_PORTS = new Set(["next", "error", "default", "unknown"]);

export const own = (record: object, key: string): boolean => Object.prototype.hasOwnProperty.call(record, key);

/** A plain record: parsed JSON or an object literal, never an array, a class instance or a function. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export const isName = (value: unknown): value is string => typeof value === "string" && NAME.test(value) && !DENIED.has(value);
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

/** A path of fixed names, without indexes or computed parts. */
export function isRefPath(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 160) return false;
  const parts = value.split(".");
  return parts.length <= FLOW_LIMITS.refParts && parts.every(isName);
}

function plainText(value: string): boolean {
  for (let at = 0; at < value.length; at += 1) {
    const code = value.charCodeAt(at);
    if (code < 32 || code === 127) return false;
  }
  return true;
}

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** The address of a wallet on a network the reports know; the shape only (02-decisions.md: C-41). */
export const isWalletAddress = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 100 && chainByFormat(value) !== undefined;

export type ReportChain = "tron" | "bitcoin";
/** The typed subject id of a wallet (contract §4): wallet:<network>:<address>, networks tron and btc. */
export const walletSubject = (chain: ReportChain, address: string) => `wallet:${chain === "bitcoin" ? "btc" : "tron"}:${address}`;

export function isWalletSubject(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 120) return false;
  return (["tron", "bitcoin"] as const).some(chain => {
    const prefix = walletSubject(chain, "");
    return value.startsWith(prefix) && chainByFormat(value.slice(prefix.length)) === chain;
  });
}

/* ---------- The condition language (ADR-010) ---------- */

export const OPERATIONS = {
  "=": "pair", "!=": "pair", ">": "pair", ">=": "pair", "<": "pair", "<=": "pair",
  and: "many", or: "many", not: "one",
  in: "pair", startsWith: "pair", endsWith: "pair", contains: "pair", hasAny: "pair",
  known: "one",
  add: "pair", sub: "pair", mul: "pair", div: "pair",
  count: "one", sum: "one", min: "one", max: "one", lower: "one", daysBetween: "pair", coalesce: "many",
} as const;
export type Operation = keyof typeof OPERATIONS;
type OperationsOf<Shape> = { [Key in Operation]: (typeof OPERATIONS)[Key] extends Shape ? Key : never }[Operation];

export type Literal = string | number | boolean | readonly string[];
export type Expr =
  | { readonly lit: Literal }
  | { readonly ref: string }
  | { readonly param: string }
  | { readonly op: OperationsOf<"pair">; readonly a: Expr; readonly b: Expr }
  | { readonly op: OperationsOf<"one">; readonly a: Expr }
  | { readonly op: OperationsOf<"many">; readonly args: readonly Expr[] };

export type ExprProblem = { readonly code: "bad_expr" | "expr_too_big" | "expr_too_deep"; readonly message: string };
const badExpr = (message: string): ExprProblem => ({ code: "bad_expr", message });

function literalProblem(value: unknown): ExprProblem | null {
  if (typeof value === "string") return value.length <= FLOW_LIMITS.stringChars ? null : badExpr("text over 2 000 characters");
  if (typeof value === "boolean") return null;
  if (typeof value === "number") return Number.isSafeInteger(value) ? null : badExpr("a JSON number must be whole; write a fraction as text");
  if (Array.isArray(value)) {
    if (value.length > FLOW_LIMITS.listItems) return badExpr("a list over 1 000 items");
    return value.every(item => typeof item === "string" && item.length <= FLOW_LIMITS.stringChars) ? null : badExpr("a list holds text only");
  }
  return badExpr("a value is text, a whole number, yes or no, or a list");
}

/** The shape of an expression, checked without running it: closed node kinds, exact keys, 200 nodes, depth 12. */
export function exprProblem(root: unknown): ExprProblem | null {
  let nodes = 0;
  const visit = (node: unknown, depth: number): ExprProblem | null => {
    if (depth > FLOW_LIMITS.exprDepth) return { code: "expr_too_deep", message: "an expression deeper than 12" };
    nodes += 1;
    if (nodes > FLOW_LIMITS.exprNodes) return { code: "expr_too_big", message: "an expression over 200 nodes" };
    if (!isRecord(node)) return badExpr("an expression is an object");
    const keys = Object.keys(node);
    if (keys.length === 1 && keys[0] === "lit") return literalProblem(node.lit);
    if (keys.length === 1 && keys[0] === "ref") return isRefPath(node.ref) ? null : badExpr("a ref is a path of fixed names");
    if (keys.length === 1 && keys[0] === "param") return isName(node.param) ? null : badExpr("a parameter is named");
    const op = node.op;
    if (typeof op !== "string" || !own(OPERATIONS, op)) return badExpr("an unknown operation");
    const shape = OPERATIONS[op as Operation];
    if (shape === "many") {
      const args = node.args;
      if (keys.length !== 2 || !Array.isArray(args) || args.length < 2 || args.length > FLOW_LIMITS.args) {
        return badExpr(`${op} takes only args, 2 to 20 of them`);
      }
      for (const arg of args) {
        const problem = visit(arg, depth + 1);
        if (problem) return problem;
      }
      return null;
    }
    if (keys.length !== (shape === "pair" ? 3 : 2) || !own(node, "a") || (shape === "pair" && !own(node, "b"))) {
      return badExpr(`${op} takes only ${shape === "pair" ? "a and b" : "a"}`);
    }
    return visit(node.a, depth + 1) ?? (shape === "pair" ? visit(node.b, depth + 1) : null);
  };
  return visit(root, 1);
}

/* ---------- The document ---------- */

const text = (max: number) => z.string().min(1).max(max).refine(plainText, "text without control characters");
const name = z.string().refine(isName, "a name: a letter, then letters, digits or _, up to 40");
const stepId = z.string().regex(STEP_ID);
const code = z.string().regex(CODE);
const httpsUrl = z.string().max(300).refine(isHttpsUrl, "an https address");
const expr = z.custom<Expr>().superRefine((node, context) => {
  const problem = exprProblem(node);
  if (problem) context.addIssue({ code: "custom", message: problem.message, params: { flow: problem.code } });
});
const sized = <Value>(record: z.ZodType<Record<string, Value>>, min: number, max: number) =>
  record.refine(value => Object.keys(value).length >= min && Object.keys(value).length <= max, `${min} to ${max} names`);

/** «own» is Merey's own heuristic; a link counts only with the point and the date the owner read it (C-42). */
const source = z.union([z.literal("own"), z.strictObject({ url: httpsUrl, ref: text(200).optional(), readOn: z.iso.date().optional() })]);
/** The public document a rule's idea comes from: a typology or a guidance, named but not quoted. */
const basis = z.strictObject({ title: text(200), url: httpsUrl });
const setMap = sized(z.record(name, expr), 1, FLOW_LIMITS.sets);

const stepCommon = { id: stepId, name: text(80) };
const STEP_TYPES = ["start", "lookup", "rules", "branch", "result", "stop"] as const;
const step = z.discriminatedUnion("type", [
  z.strictObject({ ...stepCommon, type: z.literal("start") }),
  z.strictObject({ ...stepCommon, type: z.literal("lookup"), config: z.strictObject({
    calls: z.array(z.strictObject({
      as: name,
      lookup: code,
      args: sized(z.record(name, expr), 0, FLOW_LIMITS.callArgs),
      onError: z.enum(["fail", "unknown"]),
    })).min(1).max(FLOW_LIMITS.calls),
  }) }),
  z.strictObject({ ...stepCommon, type: z.literal("rules"), config: z.strictObject({
    hit: z.enum(["first", "all", "unique"]),
    rows: z.array(z.strictObject({ id: stepId, when: expr, set: setMap, source: source.optional(), basis: basis.optional() }))
      .min(1).max(FLOW_LIMITS.rows),
    otherwise: z.strictObject({ set: setMap, source: source.optional(), basis: basis.optional() }).optional(),
  }) }),
  z.strictObject({ ...stepCommon, type: z.literal("branch"), config: z.strictObject({
    branches: z.array(z.strictObject({ name, when: expr })).min(1).max(FLOW_LIMITS.branches),
  }) }),
  z.strictObject({ ...stepCommon, type: z.literal("result"), config: z.strictObject({
    outcome: code,
    fields: z.array(z.string().refine(isRefPath, "a path of fixed names")).max(FLOW_LIMITS.resultFields).optional(),
  }) }),
  z.strictObject({ ...stepCommon, type: z.literal("stop"), config: z.strictObject({ message: code }) }),
]);

const paramCommon = { description: text(300), source: source.optional(), basis: basis.optional() };
const param = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("number"), value: z.string().refine(value => Decimal.parse(value) !== null, "a decimal written as text"), ...paramCommon }),
  z.strictObject({ type: z.literal("string"), value: z.string().max(FLOW_LIMITS.stringChars), ...paramCommon }),
  z.strictObject({ type: z.literal("bool"), value: z.boolean(), ...paramCommon }),
  z.strictObject({ type: z.literal("list"), value: z.array(z.string().max(FLOW_LIMITS.stringChars)).max(FLOW_LIMITS.listItems), ...paramCommon }),
]);

const docTest = z.strictObject({
  name: text(120),
  input: z.unknown(),
  lookups: z.record(name, z.unknown()).optional(),
  failing: z.array(name).max(FLOW_LIMITS.calls * FLOW_LIMITS.steps).optional(),
  expect: z.strictObject({
    outcome: code.optional(),
    state: z.enum(["succeeded", "failed", "limit"]).optional(),
    quality: z.enum(["complete", "partial"]).optional(),
    path: z.array(stepId).max(FLOW_LIMITS.runSteps).optional(),
    fields: z.record(z.string().refine(isRefPath), z.unknown()).optional(),
  }).refine(expect => expect.outcome !== undefined || expect.state !== undefined, "a test expects an outcome or a state"),
});

export const flowDocSchema = z.strictObject({
  v: z.literal(1),
  name: text(120),
  description: text(2000).optional(),
  trigger: z.strictObject({ type: z.literal("manual"), subject: z.literal("report") }),
  params: sized(z.record(name, param), 0, FLOW_LIMITS.params).optional(),
  steps: z.array(step).min(1).max(FLOW_LIMITS.steps),
  edges: z.array(z.strictObject({ from: stepId, port: name, to: stepId })).max(FLOW_LIMITS.edges),
  tests: z.array(docTest).max(FLOW_LIMITS.tests).optional(),
});

export type FlowDoc = z.infer<typeof flowDocSchema>;
export type Step = FlowDoc["steps"][number];
export type StepOf<Type extends Step["type"]> = Extract<Step, { type: Type }>;
export type Source = z.infer<typeof source>;

/** The input of a manual start on a saved report. The subject is the report's own wallet. */
export const reportInputSchema = z.strictObject({
  report: z.strictObject({ id: z.string().refine(isUuid, "a report id"), chain: z.enum(["tron", "bitcoin"]), address: z.string().max(100) }),
  subject: z.string().max(120),
}).refine(input => chainByFormat(input.report.address) === input.report.chain
  && input.subject === walletSubject(input.report.chain, input.report.address), "the subject is the wallet of the report");

/* ---------- Reading a file ---------- */

export type Check = "format" | "entry" | "exits" | "cycles" | "types" | "limits" | "sources" | "tests";
export type Problem = { readonly check: Check; readonly code: string; readonly at?: string; readonly detail?: string };
export type Parsed = { readonly ok: true; readonly doc: FlowDoc } | { readonly ok: false; readonly problems: readonly Problem[] };

/** Before zod: forbidden keys at any depth and the nesting depth, walked without recursion. */
function shapeProblem(root: unknown): Problem | null {
  const stack: { node: unknown; depth: number; at: string }[] = [{ node: root, depth: 1, at: "" }];
  for (let item = stack.pop(); item; item = stack.pop()) {
    const { node, depth, at } = item;
    if (typeof node !== "object" || node === null) continue;
    if (depth > FLOW_LIMITS.jsonDepth) return { check: "limits", code: "too_deep", at };
    if (Array.isArray(node)) {
      node.forEach((child, index) => stack.push({ node: child, depth: depth + 1, at: `${at}.${index}` }));
      continue;
    }
    for (const key of Object.keys(node)) {
      const path = at ? `${at}.${key}` : key;
      if (DENIED.has(key)) return { check: "format", code: "forbidden_key", at: path };
      stack.push({ node: (node as Record<string, unknown>)[key], depth: depth + 1, at: path });
    }
  }
  return null;
}

/** A step type from a later wave (review, action, …) is not in this format: the file is refused, not trimmed. */
function stepTypeProblems(raw: unknown): Problem[] {
  if (!isRecord(raw) || !Array.isArray(raw.steps)) return [];
  const known: readonly string[] = STEP_TYPES;
  return raw.steps.flatMap((item, index): Problem[] => isRecord(item) && typeof item.type === "string" && !known.includes(item.type)
    ? [{ check: "format", code: "unknown_step_type", at: `steps.${index}.type`, detail: item.type.slice(0, 40) }]
    : []);
}

type Issue = z.ZodError["issues"][number];
function fromIssue(issue: Issue): Problem {
  const at = issue.path.map(String).join(".");
  const flow = issue.code === "custom" ? (issue.params as { flow?: string } | undefined)?.flow : undefined;
  if (flow === "expr_too_big" || flow === "expr_too_deep") return { check: "limits", code: flow, at, detail: issue.message };
  if (issue.code === "too_big") return { check: "limits", code: "too_large", at, detail: issue.message };
  return { check: "format", code: "schema", at, detail: issue.message };
}

/** Ids, row ids, branch names and test names are unique where they are looked up. */
function duplicateProblems(doc: FlowDoc): Problem[] {
  const problems: Problem[] = [];
  const unique = (values: readonly string[], at: string) => {
    const seen = new Set<string>();
    for (const value of values) {
      if (seen.has(value)) problems.push({ check: "format", code: "duplicate", at: `${at}.${value}` });
      seen.add(value);
    }
  };
  unique(doc.steps.map(item => item.id), "steps");
  for (const item of doc.steps) {
    if (item.type === "rules") {
      unique(item.config.rows.map(row => row.id), item.id);
      for (const row of item.config.rows) if (row.id === "otherwise") problems.push({ check: "format", code: "reserved_name", at: `${item.id}.otherwise` });
    }
    if (item.type === "branch") {
      unique(item.config.branches.map(branch => branch.name), item.id);
      for (const branch of item.config.branches) if (RESERVED_PORTS.has(branch.name)) problems.push({ check: "format", code: "reserved_name", at: `${item.id}:${branch.name}` });
    }
  }
  unique((doc.tests ?? []).map(item => item.name), "tests");
  return problems;
}

/** Text of a scheme file to a draft document, or the reasons it is refused. Nothing in the file runs. */
export function parseFlowDoc(text: string): Parsed {
  const refuse = (problem: Problem): Parsed => ({ ok: false, problems: [problem] });
  if (typeof text !== "string") return refuse({ check: "format", code: "bad_json" });
  if (text.length > FLOW_LIMITS.textBytes || new TextEncoder().encode(text).length > FLOW_LIMITS.textBytes) {
    return refuse({ check: "limits", code: "too_large", detail: "a version is at most 256 KB" });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return refuse({ check: "format", code: "bad_json" });
  }
  const shape = shapeProblem(raw);
  if (shape) return refuse(shape);
  const types = stepTypeProblems(raw);
  if (types.length > 0) return { ok: false, problems: types };
  const parsed = flowDocSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.slice(0, 50).map(fromIssue) };
  const duplicates = duplicateProblems(parsed.data);
  return duplicates.length > 0 ? { ok: false, problems: duplicates } : { ok: true, doc: parsed.data };
}
