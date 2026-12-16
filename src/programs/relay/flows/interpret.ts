/* The interpreter of a scheme (02-decisions.md «Исполнение»; ADR-011; C-13, C-24). It walks the steps of one document
   from its start and returns the plan of a run: the path, the trace, the outcome and the working document. It has one
   port, `lookup`, and nothing else: it cannot write, and the caller decides what of the plan is stored. */
import { Decimal } from "./decimal";
import { FlowFault, UNKNOWN, condition, evaluate, type Env, type FaultCode, type Outcome } from "./evaluate";
import { isLookupName, lookupArgs, lookupResult, type LookupArgs, type LookupName } from "./lookups";
import { FLOW_LIMITS, isRecord, reportInputSchema, type FlowDoc, type StepOf } from "./schema";

export type LookupRequest = { readonly lookup: LookupName; readonly as: string; readonly args: LookupArgs };
export type LookupPort = (request: LookupRequest) => Promise<unknown>;
type Ports = { readonly lookup: LookupPort };
export type RunOptions = { readonly clock?: () => number };

export type Json = string | boolean | null | readonly Json[] | { readonly [key: string]: Json };
export type Quality = "complete" | "partial";
export type Read = { readonly as: string; readonly lookup: string; readonly ok: boolean; readonly code?: string };
export type TraceEntry = { s: string; port: string | null; ms: number; hit?: string[]; unknown?: string[]; read?: Read[] };
export type RunPlan = {
  readonly state: "succeeded" | "failed" | "limit";
  readonly outcome: string | null;
  readonly quality: Quality;
  readonly fault: { readonly code: FaultCode | "bad_input"; readonly step: string | null; readonly message: string } | null;
  readonly path: readonly string[];
  readonly trace: readonly TraceEntry[];
  readonly fields: Readonly<Record<string, Json>> | null;
  /** The working document without the input: what the steps read and decided, as JSON. */
  readonly doc: Readonly<Record<string, Json>>;
};

/** Decimals become their exact text; unknown is null in a field and left out of a record. */
function toJson(value: unknown): Json {
  if (value === UNKNOWN || value === undefined || value === null) return null;
  if (value instanceof Decimal) return value.toString();
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map(toJson);
  if (isRecord(value)) {
    const out: Record<string, Json> = {};
    for (const key of Object.keys(value)) if (value[key] !== undefined && value[key] !== UNKNOWN) out[key] = toJson(value[key]);
    return out;
  }
  throw new FlowFault("type", "a value that is not data");
}

function isOnlyLookup(ports: unknown): ports is Ports {
  return isRecord(ports) && Object.getPrototypeOf(ports) === Object.prototype
    && Object.getOwnPropertyNames(ports).join() === "lookup" && typeof ports.lookup === "function";
}

/** A promise that loses to the end of the segment. The timer is always cleared. */
async function within<Value>(work: Promise<Value>, ms: number): Promise<Value> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new FlowFault("limit", "the segment took more than 10 s")), Math.max(0, ms));
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** A value an argument can carry: text, or a number as its exact text. */
function argument(value: Outcome): string | undefined {
  if (typeof value === "string") return value;
  if (value instanceof Decimal) return value.toString();
  return undefined;
}

export async function interpret(doc: FlowDoc, input: unknown, ports: Ports, options: RunOptions = {}): Promise<RunPlan> {
  if (!isOnlyLookup(ports)) throw new Error("interpret takes only the lookup port");
  const clock = options.clock ?? (() => Date.now());
  const began = clock();
  const path: string[] = [];
  const trace: TraceEntry[] = [];
  const work: Record<string, unknown> = {};
  let quality: Quality = "complete";

  const plan = (state: RunPlan["state"], outcome: string | null, fault: RunPlan["fault"], fields: RunPlan["fields"]): RunPlan => {
    const decided: Record<string, Json> = {};
    for (const key of Object.keys(work)) if (key !== "input") decided[key] = toJson(work[key]);
    return { state, outcome, quality, fault, path, trace, fields, doc: decided };
  };

  const parsedInput = reportInputSchema.safeParse(input);
  if (!parsedInput.success) return plan("failed", null, { code: "bad_input", step: null, message: "the input is not a saved report of a wallet" }, null);
  work.input = parsedInput.data;

  const params: Record<string, unknown> = {};
  for (const [name, param] of Object.entries(doc.params ?? {})) {
    params[name] = param.type === "number" ? Decimal.parse(param.value) : param.value;
  }
  const env: Env = { scope: work, params, budget: { left: FLOW_LIMITS.evalNodes } };
  const steps = new Map(doc.steps.map(item => [item.id, item]));
  const exits = new Map<string, string[]>();
  for (const edge of doc.edges) exits.set(`${edge.from}:${edge.port}`, [...(exits.get(`${edge.from}:${edge.port}`) ?? []), edge.to]);
  const overdue = () => clock() - began > FLOW_LIMITS.segmentMs;
  let asked = 0;

  async function lookups(step: StepOf<"lookup">, entry: TraceEntry): Promise<string> {
    const reads: Read[] = [];
    entry.read = reads;
    for (const call of step.config.calls) {
      // Every call counts, whatever it answers: a run asks at most FLOW_LIMITS.lookupCalls named queries (C-13; review F2).
      asked += 1;
      if (asked > FLOW_LIMITS.lookupCalls) throw new FlowFault("limit", `the run asked more than ${FLOW_LIMITS.lookupCalls} named queries`);
      const failed = (code: string) => {
        reads.push({ as: call.as, lookup: call.lookup, ok: false, code });
        quality = "partial";
        return call.onError === "fail";
      };
      if (!isLookupName(call.lookup)) throw new FlowFault("invalid", "no such named query");
      const given: Record<string, string> = {};
      let unknownArgument = false;
      for (const [key, expr] of Object.entries(call.args)) {
        const value = argument(evaluate(expr, env));
        if (value === undefined) unknownArgument = true;
        else given[key] = value;
      }
      if (unknownArgument) {
        if (failed("unknown_args")) return "error";
        continue;
      }
      const args = lookupArgs(call.lookup, given);
      if (!args.ok) {
        if (failed(args.code)) return "error";
        continue;
      }
      let raw: unknown;
      try {
        const request: LookupRequest = { lookup: call.lookup, as: call.as, args: args.args };
        raw = await within(Promise.resolve().then(() => ports.lookup(request)), FLOW_LIMITS.segmentMs - (clock() - began));
      } catch (error) {
        if (error instanceof FlowFault) throw error;
        if (failed("lookup_failed")) return "error";
        continue;
      }
      if (overdue()) throw new FlowFault("limit", "the segment took more than 10 s");
      const result = lookupResult(call.lookup, raw);
      if (!result.ok) {
        if (failed(result.code)) return "error";
        continue;
      }
      work[call.as] = result.value;
      reads.push({ as: call.as, lookup: call.lookup, ok: true });
    }
    return "next";
  }

  function rules(step: StepOf<"rules">, entry: TraceEntry) {
    const { hit, rows, otherwise } = step.config;
    const matched: (typeof rows)[number][] = [];
    const unknown: string[] = [];
    for (const row of rows) {
      const value = condition(row.when, env);
      if (value === UNKNOWN) unknown.push(row.id);
      else if (value) matched.push(row);
      if (hit === "first" && (value === UNKNOWN || value)) break;
    }
    if (hit === "unique" && matched.length > 1) throw new FlowFault("not_unique", `rows ${matched.map(row => row.id).join(", ")} are all true`);
    if (unknown.length > 0) {
      // Unknown above the decision: the names stay unknown, never the «otherwise» answer.
      entry.unknown = unknown;
      quality = "partial";
      for (const row of rows) for (const name of Object.keys(row.set)) delete work[name];
      return;
    }
    const chosen = matched.length > 0 ? matched : otherwise ? [otherwise] : [];
    if (chosen.length === 0) throw new FlowFault("invalid", "no row is true and there is no otherwise");
    entry.hit = matched.length > 0 ? matched.map(row => row.id) : ["otherwise"];
    const written = new Map<string, unknown>();
    for (const name of Object.keys(chosen[0].set)) {
      const values = chosen.map(row => evaluate(row.set[name], env));
      if (values.includes(UNKNOWN)) written.set(name, UNKNOWN);
      else if (hit !== "all") written.set(name, values[0]);
      else written.set(name, values.map(value => {
        const item = argument(value);
        if (item === undefined) throw new FlowFault("type", "rows under «all» set text or numbers");
        return item;
      }));
    }
    for (const [name, value] of written) {
      if (value === UNKNOWN) delete work[name];
      else work[name] = value;
    }
  }

  function branch(step: StepOf<"branch">, entry: TraceEntry): string {
    for (const item of step.config.branches) {
      const value = condition(item.when, env);
      if (value === UNKNOWN) {
        entry.unknown = [item.name];
        quality = "partial";
        return "unknown";
      }
      if (value) {
        entry.hit = [item.name];
        return item.name;
      }
    }
    return "default";
  }

  const starts = doc.steps.filter(item => item.type === "start");
  let current = starts.length === 1 ? starts[0].id : "";
  try {
    if (!current) throw new FlowFault("invalid", "a scheme has exactly one start");
    for (;;) {
      if (path.length >= FLOW_LIMITS.runSteps) throw new FlowFault("limit", "the run took more than 200 steps");
      if (overdue()) throw new FlowFault("limit", "the segment took more than 10 s");
      const step = steps.get(current);
      if (!step) throw new FlowFault("no_edge", `no step ${current}`);
      path.push(step.id);
      const entry: TraceEntry = { s: step.id, port: null, ms: 0 };
      trace.push(entry);
      const stepBegan = clock();
      let port: string;
      switch (step.type) {
        case "start":
          port = "next";
          break;
        case "lookup":
          port = await lookups(step, entry);
          break;
        case "rules":
          rules(step, entry);
          port = "next";
          break;
        case "branch":
          port = branch(step, entry);
          break;
        case "result": {
          const fields: Record<string, Json> = {};
          for (const field of step.config.fields ?? []) fields[field] = toJson(evaluate({ ref: field }, env));
          entry.ms = clock() - stepBegan;
          return plan("succeeded", step.config.outcome, null, fields);
        }
        case "stop":
          entry.ms = clock() - stepBegan;
          return plan("failed", step.config.message, null, null);
      }
      entry.port = port;
      entry.ms = clock() - stepBegan;
      const targets = exits.get(`${step.id}:${port}`) ?? [];
      if (targets.length !== 1) throw new FlowFault("no_edge", `exit ${step.id}:${port} has ${targets.length} edges`);
      current = targets[0];
    }
  } catch (error) {
    if (!(error instanceof FlowFault)) throw error;
    const step = path.length > 0 ? path[path.length - 1] : null;
    return plan(error.code === "limit" ? "limit" : "failed", null, { code: error.code, step, message: error.message }, null);
  }
}
