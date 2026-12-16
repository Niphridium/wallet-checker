/* Checks before release (02-decisions.md «Проверки перед выпуском»; C-18, C-41, C-42). Every save shows the same
   checks as warnings; a release runs them on the server and never takes a browser's results. Tests of the document
   run on the pure interpreter with the answers written in the test: there is no network and no write. */
import { Decimal } from "./decimal";
import { interpret, type RunPlan } from "./interpret";
import { LOOKUPS, isListName, isLookupName, type FieldType } from "./lookups";
import { isRecord, isWalletAddress, own, parseFlowDoc, type Expr, type FlowDoc, type Problem, type Source, type Step } from "./schema";

/** Static types: `dec` is a literal text that is also an exact number, so it fits both. `obj` is a whole lookup answer. */
type Ty = "num" | "dec" | "str" | "bool" | "list" | "obj";
type Declared = { readonly fields: Readonly<Record<string, FieldType>> | null } | { readonly ty: Ty | null };
const FIELD_TYPES: Readonly<Record<FieldType, Ty>> = { num: "num", str: "str", bool: "bool", list: "list" };
const PARAM_TYPES: Readonly<Record<"number" | "string" | "bool" | "list", Ty>> = { number: "num", string: "str", bool: "bool", list: "list" };
const INPUT_FIELDS: Readonly<Record<string, Ty>> = {
  input: "obj", "input.report": "obj", "input.report.id": "str", "input.report.chain": "str", "input.report.address": "str", "input.subject": "str",
};
const numeric = (ty: Ty) => ty === "num" || ty === "dec";
const textual = (ty: Ty) => ty === "str" || ty === "dec";
/** Two types one name may hold, or null when they do not fit together. */
function merge(a: Ty, b: Ty): Ty | null {
  if (a === b) return a;
  if (numeric(a) && numeric(b)) return "num";
  if (textual(a) && textual(b)) return "str";
  return null;
}

/** The exits of a step. A lookup has `error` only when a call can fail into it. */
function portsOf(step: Step): string[] {
  switch (step.type) {
    case "start":
    case "rules":
      return ["next"];
    case "lookup":
      return step.config.calls.some(call => call.onError === "fail") ? ["next", "error"] : ["next"];
    case "branch":
      return [...step.config.branches.map(item => item.name), "default", "unknown"];
    case "result":
    case "stop":
      return [];
  }
}

function reach(from: readonly string[], next: ReadonlyMap<string, readonly string[]>): Set<string> {
  const seen = new Set(from);
  const queue = [...from];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    for (const target of next.get(id) ?? []) if (!seen.has(target)) {
      seen.add(target);
      queue.push(target);
    }
  }
  return seen;
}

type Graph = { problems: Problem[]; next: Map<string, string[]>; reached: Set<string>; order: string[] | null };

/** Entry and ends, exits, cycles. The order is topological, and only when the graph is sound enough to type. */
function graph(doc: FlowDoc): Graph {
  const problems: Problem[] = [];
  const steps = new Map(doc.steps.map(item => [item.id, item]));
  const next = new Map<string, string[]>(doc.steps.map(item => [item.id, []]));
  const edgesFrom = new Map<string, number>();
  let sound = true;
  for (const edge of doc.edges) {
    const from = steps.get(edge.from);
    const to = steps.get(edge.to);
    const at = `${edge.from}:${edge.port}`;
    if (!from || !to) {
      problems.push({ check: "exits", code: "edge_to_missing_step", at });
      sound = false;
      continue;
    }
    if (!portsOf(from).includes(edge.port)) {
      problems.push({ check: "exits", code: "unknown_port", at });
      continue;
    }
    if (to.type === "start") problems.push({ check: "exits", code: "edge_into_start", at });
    edgesFrom.set(at, (edgesFrom.get(at) ?? 0) + 1);
    next.get(edge.from)?.push(edge.to);
  }
  for (const step of doc.steps) {
    for (const port of portsOf(step)) {
      const count = edgesFrom.get(`${step.id}:${port}`) ?? 0;
      if (count === 0) problems.push({ check: "exits", code: "port_without_edge", at: `${step.id}:${port}` });
      if (count > 1) problems.push({ check: "exits", code: "two_edges_from_port", at: `${step.id}:${port}` });
    }
    if (step.type === "rules" && !step.config.otherwise) problems.push({ check: "exits", code: "rules_without_otherwise", at: step.id });
  }

  const starts = doc.steps.filter(item => item.type === "start");
  let reached = new Set<string>();
  if (starts.length !== 1) {
    problems.push({ check: "entry", code: "start_count", detail: String(starts.length) });
    sound = false;
  } else {
    reached = reach([starts[0].id], next);
    for (const step of doc.steps) if (!reached.has(step.id)) problems.push({ check: "entry", code: "unreachable", at: step.id });
    const back = new Map<string, string[]>(doc.steps.map(item => [item.id, []]));
    for (const [from, targets] of next) for (const target of targets) back.get(target)?.push(from);
    const ending = reach(doc.steps.filter(item => item.type === "result" || item.type === "stop").map(item => item.id), back);
    for (const id of reached) if (!ending.has(id)) problems.push({ check: "entry", code: "no_end", at: id });
  }

  const incoming = new Map<string, number>(doc.steps.map(item => [item.id, 0]));
  for (const targets of next.values()) for (const target of targets) incoming.set(target, (incoming.get(target) ?? 0) + 1);
  const queue = doc.steps.filter(item => incoming.get(item.id) === 0).map(item => item.id);
  const order: string[] = [];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    order.push(id);
    for (const target of next.get(id) ?? []) {
      const left = (incoming.get(target) ?? 0) - 1;
      incoming.set(target, left);
      if (left === 0) queue.push(target);
    }
  }
  if (order.length < doc.steps.length) {
    problems.push({ check: "cycles", code: "cycle", at: doc.steps.find(item => !order.includes(item.id))?.id });
    sound = false;
  }
  return { problems, next, reached, order: sound ? order : null };
}

/** Names on every path, operations for their types, parameters and named queries that exist (the «Типы» check). */
function types(doc: FlowDoc, { next, reached, order }: Graph & { order: string[] }): Problem[] {
  const problems: Problem[] = [];
  const steps = new Map(doc.steps.map(item => [item.id, item]));
  const declared = new Map<string, Declared>();
  const after = new Map<string, Set<string>>();
  const before = new Map<string, string[]>();
  for (const [from, targets] of next) for (const target of targets) before.set(target, [...(before.get(target) ?? []), from]);
  const problem = (code: string, at: string, detail?: string) => problems.push({ check: "types", code, at, detail });
  const declare = (name: string, at: string, value: Declared) => {
    if (name === "input" || declared.has(name)) problem("name_taken", at, name);
    else declared.set(name, value);
  };

  function refType(path: string, names: ReadonlySet<string>, at: string): Ty | null {
    const parts = path.split(".");
    if (!names.has(parts[0])) {
      problem("undeclared_ref", at, path);
      return null;
    }
    if (parts[0] === "input") {
      if (own(INPUT_FIELDS, path)) return INPUT_FIELDS[path];
      problem("unknown_field", at, path);
      return null;
    }
    const known = declared.get(parts[0]);
    if (!known) return null;
    if ("fields" in known) {
      if (known.fields === null) return null;
      if (parts.length === 1) return "obj";
      if (parts.length === 2 && own(known.fields, parts[1])) return FIELD_TYPES[known.fields[parts[1]]];
    } else if (parts.length === 1) return known.ty;
    problem("unknown_field", at, path);
    return null;
  }

  function typeOf(expr: Expr, names: ReadonlySet<string>, at: string): Ty | null {
    if ("lit" in expr) {
      const value = expr.lit;
      if (typeof value === "string") return Decimal.parse(value) ? "dec" : "str";
      return typeof value === "number" ? "num" : typeof value === "boolean" ? "bool" : "list";
    }
    if ("ref" in expr) return refType(expr.ref, names, at);
    if ("param" in expr) {
      const params = doc.params ?? {};
      if (own(params, expr.param)) return PARAM_TYPES[params[expr.param].type];
      problem("unknown_param", at, expr.param);
      return null;
    }
    const parts = "args" in expr ? expr.args : "b" in expr ? [expr.a, expr.b] : [expr.a];
    const found = parts.map(part => typeOf(part, names, at));
    if (found.some(ty => ty === null)) return null;
    const tys = found as Ty[];
    const [a, b] = tys;
    let result: Ty | null;
    switch (expr.op) {
      case "=":
      case "!=":
        result = (numeric(a) && numeric(b)) || (textual(a) && textual(b)) || (a === "bool" && b === "bool") ? "bool" : null;
        break;
      case ">":
      case ">=":
      case "<":
      case "<=":
        result = numeric(a) && numeric(b) ? "bool" : null;
        break;
      case "and":
      case "or":
        result = tys.every(ty => ty === "bool") ? "bool" : null;
        break;
      case "not":
        result = a === "bool" ? "bool" : null;
        break;
      case "in":
        result = textual(a) && b === "list" ? "bool" : null;
        break;
      case "hasAny":
        result = a === "list" && b === "list" ? "bool" : null;
        break;
      case "startsWith":
      case "endsWith":
      case "contains":
        result = textual(a) && textual(b) ? "bool" : null;
        break;
      case "known":
        result = "bool";
        break;
      case "add":
      case "sub":
      case "mul":
      case "div":
        result = numeric(a) && numeric(b) ? "num" : null;
        break;
      case "count":
      case "sum":
      case "min":
      case "max":
        result = a === "list" ? "num" : null;
        break;
      case "lower":
        result = textual(a) ? "str" : null;
        break;
      case "daysBetween":
        result = textual(a) && textual(b) ? "num" : null;
        break;
      case "coalesce":
        result = tys.reduce<Ty | null>((common, ty) => (common === null ? null : merge(common, ty)), a);
        if (result === "obj") result = null;
        break;
    }
    if (result === null) problem("type_mismatch", at, expr.op);
    return result;
  }

  const condition = (expr: Expr, names: ReadonlySet<string>, at: string) => {
    const ty = typeOf(expr, names, at);
    if (ty !== null && ty !== "bool") problem("type_mismatch", at, "a condition is yes or no");
  };

  for (const id of order) {
    const step = steps.get(id);
    if (!step || !reached.has(id)) continue;
    const from = (before.get(id) ?? []).filter(item => after.has(item)).map(item => after.get(item) as Set<string>);
    const names = step.type === "start" ? new Set(["input"])
      : from.reduce((common, set) => new Set([...common].filter(name => set.has(name))), from[0] ?? new Set<string>());
    const out = new Set(names);
    if (step.type === "lookup") {
      for (const call of step.config.calls) {
        const at = `${step.id}.${call.as}`;
        if (!isLookupName(call.lookup)) {
          problem("unknown_lookup", at, call.lookup);
          declare(call.as, at, { fields: null });
          out.add(call.as);
          continue;
        }
        const spec = LOOKUPS[call.lookup];
        const wanted: Readonly<Record<string, string>> = spec.args;
        const keys = Object.keys(call.args);
        if (keys.length !== Object.keys(wanted).length || !Object.keys(wanted).every(key => own(call.args, key))) {
          problem("bad_lookup_args", at, keys.join(", "));
        } else {
          for (const key of keys) {
            const expr = call.args[key];
            if (wanted[key] === "listName") {
              // A literal name, so the release can pin which list the version reads (C-41).
              if (!("lit" in expr) || !isListName(expr.lit)) problem("bad_lookup_args", at, `${key} is the name of a list, written as is`);
            } else if (wanted[key] === "wallet") {
              // Only a wallet address goes to a personal list: the report's own address, or an address written as is (C-41).
              const address = ("ref" in expr && expr.ref === "input.report.address") || ("lit" in expr && isWalletAddress(expr.lit));
              if (!address) problem("not_wallet_address", at, key);
              else typeOf(expr, out, at);
            } else {
              const ty = typeOf(expr, out, at);
              if (ty !== null && !textual(ty)) problem("type_mismatch", at, key);
            }
          }
        }
        declare(call.as, at, { fields: spec.fields });
        out.add(call.as);
      }
    } else if (step.type === "rules") {
      const { hit, rows, otherwise } = step.config;
      for (const row of rows) condition(row.when, names, `${step.id}.${row.id}`);
      const sets = [...rows.map(row => ({ at: `${step.id}.${row.id}`, set: row.set })), ...(otherwise ? [{ at: `${step.id}.otherwise`, set: otherwise.set }] : [])];
      const written = Object.keys(sets[0].set);
      for (const item of sets) {
        const keys = Object.keys(item.set);
        if (keys.length !== written.length || !written.every(name => own(item.set, name))) problem("rules_set_mismatch", item.at, "every row sets the same names");
      }
      for (const name of written) {
        let common: Ty | null = null;
        let fits = true;
        for (const item of sets) {
          if (!own(item.set, name)) continue;
          const ty = typeOf(item.set[name], names, item.at);
          if (ty === null) continue;
          if (hit === "all" && !numeric(ty) && !textual(ty)) problem("type_mismatch", item.at, `${name}: rows under «all» set text or numbers`);
          const merged: Ty | null = common === null ? ty : merge(common, ty);
          if (merged === null) fits = false;
          else common = merged;
        }
        if (!fits) problem("rules_set_mismatch", step.id, `${name} has different types in different rows`);
        declare(name, `${step.id}.${name}`, { ty: hit === "all" ? "list" : fits ? common : null });
        out.add(name);
      }
    } else if (step.type === "branch") {
      for (const item of step.config.branches) condition(item.when, names, `${step.id}:${item.name}`);
    } else if (step.type === "result") {
      for (const field of step.config.fields ?? []) refType(field, names, `${step.id}.fields`);
    }
    after.set(id, out);
  }
  return problems;
}

/** Every rule row, every «otherwise» and every parameter: «own», or a link with the point and the date it was read (C-42). */
function sources(doc: FlowDoc): Problem[] {
  const problems: Problem[] = [];
  const check = (source: Source | undefined, at: string) => {
    if (source === undefined) problems.push({ check: "sources", code: "source_missing", at });
    else if (source !== "own" && (!source.ref || !source.readOn)) problems.push({ check: "sources", code: "source_incomplete", at });
  };
  for (const [name, param] of Object.entries(doc.params ?? {})) check(param.source, `params.${name}`);
  for (const step of doc.steps) {
    if (step.type !== "rules") continue;
    for (const row of step.config.rows) check(row.source, `${step.id}.${row.id}`);
    if (step.config.otherwise) check(step.config.otherwise.source, `${step.id}.otherwise`);
  }
  return problems;
}

/** All checks of the table except the tests themselves. */
export function validateFlow(doc: FlowDoc): Problem[] {
  const found = graph(doc);
  const typed = found.order ? types(doc, { ...found, order: found.order }) : [];
  return [...found.problems, ...typed, ...sources(doc)];
}

function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameJson(item, b[index]));
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => own(b, key) && sameJson(a[key], b[key]));
  }
  return a === b;
}

export type TestResult = { readonly name: string; readonly ok: boolean; readonly plan: RunPlan; readonly mismatches: readonly string[] };

/** The tests written in the document, on the interpreter with the test's own answers. A failing query throws, as a real one would. */
export async function runDocTests(doc: FlowDoc): Promise<TestResult[]> {
  const results: TestResult[] = [];
  for (const item of doc.tests ?? []) {
    const failing = new Set(item.failing ?? []);
    const answers = item.lookups ?? {};
    const plan = await interpret(doc, item.input, {
      lookup: async request => {
        if (failing.has(request.as) || !own(answers, request.as)) throw new Error("the test gives no answer");
        return answers[request.as];
      },
    });
    const { expect } = item;
    const mismatches: string[] = [];
    if (expect.outcome !== undefined && plan.outcome !== expect.outcome) mismatches.push("outcome");
    if (expect.state !== undefined && plan.state !== expect.state) mismatches.push("state");
    if (expect.quality !== undefined && plan.quality !== expect.quality) mismatches.push("quality");
    if (expect.path !== undefined && !sameJson(plan.path, expect.path)) mismatches.push("path");
    for (const [field, value] of Object.entries(expect.fields ?? {})) {
      if (!plan.fields || !own(plan.fields, field) || !sameJson(plan.fields[field], value)) mismatches.push(`fields.${field}`);
    }
    results.push({ name: item.name, ok: mismatches.length === 0, plan, mismatches });
  }
  return results;
}

export type ReleaseCheck = { readonly ok: boolean; readonly doc: FlowDoc | null; readonly problems: readonly Problem[]; readonly tests: readonly TestResult[] };

/** The whole release check of a file's text: the format, every check of the table, and the document's tests. */
export async function checkRelease(text: string): Promise<ReleaseCheck> {
  const parsed = parseFlowDoc(text);
  if (!parsed.ok) return { ok: false, doc: null, problems: parsed.problems, tests: [] };
  const problems = validateFlow(parsed.doc);
  const tests = await runDocTests(parsed.doc);
  if (tests.length === 0) problems.push({ check: "tests", code: "no_tests" });
  for (const result of tests) if (!result.ok) problems.push({ check: "tests", code: "test_failed", at: result.name, detail: result.mismatches.join(", ") });
  const tested = new Set(tests.flatMap(result => result.plan.path));
  for (const step of parsed.doc.steps) {
    if ((step.type === "result" || step.type === "stop") && tests.length > 0 && !tested.has(step.id)) {
      problems.push({ check: "tests", code: "terminal_not_tested", at: step.id });
    }
  }
  return { ok: problems.length === 0, doc: parsed.doc, problems, tests };
}
