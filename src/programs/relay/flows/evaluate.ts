/* The evaluator of the condition language (ADR-010; C-13, C-17). It walks a closed JSON tree: no text is parsed as code,
   no name is computed, nothing is called by name. Three values (Kleene): yes, no, unknown. A missing field is unknown.
   Numbers are exact decimals. Every node costs one unit of the segment budget; lists cost their length. */
import { Decimal, DecimalOverflow } from "./decimal";
import { FLOW_LIMITS, exprProblem, isRecord, own, type Expr } from "./schema";

export const UNKNOWN: unique symbol = Symbol("unknown");
export type Unknown = typeof UNKNOWN;
export type Value = string | boolean | Decimal | readonly string[] | Readonly<Record<string, unknown>>;
export type Outcome = Value | Unknown;

export type FaultCode = "invalid" | "type" | "overflow" | "limit" | "not_unique" | "no_edge";
export class FlowFault extends Error {
  constructor(readonly code: FaultCode, message: string) {
    super(message);
    this.name = "FlowFault";
  }
}

/** What an expression may read: the working document, the version's parameters, and the budget left in the segment. */
export type Env = {
  readonly scope: Readonly<Record<string, unknown>>;
  readonly params: Readonly<Record<string, unknown>>;
  readonly budget: { left: number };
};

function charge(env: Env, units: number) {
  env.budget.left -= units;
  if (env.budget.left < 0) throw new FlowFault("limit", "the segment evaluated more than 20 000 nodes");
}

/** A value from the data; anything else is a fault of the type, never a guess. */
function fromData(raw: unknown): Outcome {
  if (raw === undefined || raw === null) return UNKNOWN;
  if (typeof raw === "string") {
    if (raw.length > FLOW_LIMITS.stringChars) throw new FlowFault("limit", "text over 2 000 characters");
    return raw;
  }
  if (typeof raw === "boolean" || raw instanceof Decimal) return raw;
  if (typeof raw === "number") {
    if (Number.isSafeInteger(raw)) return Decimal.fromInteger(raw);
    throw new FlowFault("type", "a number in the data is not exact");
  }
  if (Array.isArray(raw)) {
    if (raw.length > FLOW_LIMITS.listItems) throw new FlowFault("limit", "a list over 1 000 items");
    if (!raw.every(item => typeof item === "string")) throw new FlowFault("type", "a list holds text only");
    return raw as readonly string[];
  }
  if (isRecord(raw)) return raw;
  throw new FlowFault("type", "a value of an unknown kind");
}

/** Own fields of plain records only: the prototype chain is never read. */
function read(path: string, scope: Readonly<Record<string, unknown>>): Outcome {
  let current: unknown = scope;
  for (const part of path.split(".")) {
    if (!isRecord(current) || !own(current, part)) return UNKNOWN;
    current = current[part];
  }
  return fromData(current);
}

function decimal(value: Value): Decimal {
  if (value instanceof Decimal) return value;
  if (typeof value === "string") {
    const parsed = Decimal.parse(value);
    if (parsed) return parsed;
  }
  throw new FlowFault("type", "a number is expected");
}

function text(value: Value): string {
  if (typeof value === "string") return value;
  throw new FlowFault("type", "text is expected");
}

function list(value: Value, env: Env): readonly string[] {
  if (!Array.isArray(value)) throw new FlowFault("type", "a list is expected");
  charge(env, value.length);
  return value as readonly string[];
}

function truth(value: Outcome): boolean | Unknown {
  if (value === UNKNOWN || typeof value === "boolean") return value;
  throw new FlowFault("type", "yes, no or unknown is expected");
}

/** A number equals its decimal text; text equals text exactly; yes equals yes. Anything else cannot be compared. */
function same(a: Value, b: Value): boolean {
  if (a instanceof Decimal || b instanceof Decimal) return decimal(a).compare(decimal(b)) === 0;
  if (typeof a === "string" && typeof b === "string") return a === b;
  if (typeof a === "boolean" && typeof b === "boolean") return a === b;
  throw new FlowFault("type", "these values cannot be compared");
}

const DAY_MS = 86_400_000;
function digits(source: string, from: number, to: number): number {
  let value = 0;
  for (let at = from; at < to; at += 1) {
    const digit = source.charCodeAt(at) - 48;
    if (digit < 0 || digit > 9) return -1;
    value = value * 10 + digit;
  }
  return value;
}
function daysInMonth(year: number, month: number): number {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}
/** Days since 1970-01-01 of a civil date, in whole numbers (H. Hinnant's algorithm). */
function civilDays(year: number, month: number, day: number): number {
  const shifted = month <= 2 ? year - 1 : year;
  const era = (shifted - (shifted % 400)) / 400;
  const yearOfEra = shifted - era * 400;
  const monthIndex = month > 2 ? month - 3 : month + 9;
  const dayOfYear = (153 * monthIndex + 2 - ((153 * monthIndex + 2) % 5)) / 5 + day - 1;
  const dayOfEra = yearOfEra * 365 + (yearOfEra - (yearOfEra % 4)) / 4 - (yearOfEra - (yearOfEra % 100)) / 100 + dayOfYear;
  return era * 146_097 + dayOfEra - 719_468;
}
/** Milliseconds of an ISO date (YYYY-MM-DD) or UTC time (YYYY-MM-DDTHH:MM:SS[.fraction](Z|+00:00)); free text is null. */
function isoMillis(value: string): number | null {
  if (value.length < 10 || value.length > 35 || value[4] !== "-" || value[7] !== "-") return null;
  const year = digits(value, 0, 4), month = digits(value, 5, 7), day = digits(value, 8, 10);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  let millis = civilDays(year, month, day) * DAY_MS;
  if (value.length === 10) return millis;
  if (value[10] !== "T" || value[13] !== ":" || value[16] !== ":") return null;
  const hour = digits(value, 11, 13), minute = digits(value, 14, 16), second = digits(value, 17, 19);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
  millis += hour * 3_600_000 + minute * 60_000 + second * 1000;
  let at = 19;
  if (value[at] === ".") {
    let end = at + 1;
    while (end < value.length && value.charCodeAt(end) >= 48 && value.charCodeAt(end) <= 57) end += 1;
    const fraction = value.slice(at + 1, end);
    if (fraction.length < 1 || fraction.length > 9) return null;
    millis += digits(fraction.slice(0, 3).padEnd(3, "0"), 0, 3);
    at = end;
  }
  const zone = value.slice(at);
  return zone === "Z" || zone === "+00:00" ? millis : null;
}

/** Own keys only, so a polluted prototype could not change which kind of node this is. */
const has = <Key extends string>(node: Expr, key: Key): node is Extract<Expr, Record<Key, unknown>> => own(node, key);

function walk(node: Expr, env: Env): Outcome {
  charge(env, 1);
  if (has(node, "lit")) {
    const value = node.lit;
    if (typeof value === "number") return Decimal.fromInteger(value);
    if (Array.isArray(value)) charge(env, value.length);
    return value as Value;
  }
  if (has(node, "ref")) return read(node.ref, env.scope);
  if (has(node, "param")) {
    if (!own(env.params, node.param)) throw new FlowFault("invalid", "no such parameter");
    return fromData(env.params[node.param]);
  }
  if (has(node, "args")) {
    const values = node.args.map(arg => walk(arg, env));
    if (node.op === "coalesce") return values.find(value => value !== UNKNOWN) ?? UNKNOWN;
    const truths = values.map(truth);
    const decisive = node.op !== "and";
    if (truths.includes(decisive)) return decisive;
    return truths.includes(UNKNOWN) ? UNKNOWN : !decisive;
  }
  if (!has(node, "b")) {
    const value = walk(node.a, env);
    if (node.op === "known") return value !== UNKNOWN;
    if (value === UNKNOWN) return UNKNOWN;
    switch (node.op) {
      case "not": {
        const flag = truth(value);
        return flag === UNKNOWN ? UNKNOWN : !flag;
      }
      case "count":
        return Decimal.fromInteger(list(value, env).length);
      case "sum":
        return list(value, env).reduce((total, item) => total.plus(decimal(item)), Decimal.fromInteger(0));
      case "min":
      case "max": {
        const items = list(value, env).map(decimal);
        if (items.length === 0) return UNKNOWN;
        const wanted = node.op === "min" ? -1 : 1;
        return items.reduce((best, item) => (item.compare(best) === wanted ? item : best));
      }
      case "lower": {
        const lowered = text(value).toLowerCase();
        if (lowered.length > FLOW_LIMITS.stringChars) throw new FlowFault("limit", "text over 2 000 characters");
        return lowered;
      }
    }
  }
  const a = walk(node.a, env);
  const b = walk(node.b, env);
  if (a === UNKNOWN || b === UNKNOWN) return UNKNOWN;
  switch (node.op) {
    case "=":
      return same(a, b);
    case "!=":
      return !same(a, b);
    case ">":
      return decimal(a).compare(decimal(b)) > 0;
    case ">=":
      return decimal(a).compare(decimal(b)) >= 0;
    case "<":
      return decimal(a).compare(decimal(b)) < 0;
    case "<=":
      return decimal(a).compare(decimal(b)) <= 0;
    case "in":
      return list(b, env).includes(text(a));
    case "hasAny": {
      const wanted = new Set(list(b, env));
      return list(a, env).some(item => wanted.has(item));
    }
    case "startsWith":
      return text(a).startsWith(text(b));
    case "endsWith":
      return text(a).endsWith(text(b));
    case "contains":
      return text(a).includes(text(b));
    case "add":
      return decimal(a).plus(decimal(b));
    case "sub":
      return decimal(a).minus(decimal(b));
    case "mul":
      return decimal(a).times(decimal(b));
    case "div":
      return decimal(a).dividedBy(decimal(b)) ?? UNKNOWN;
    case "daysBetween": {
      const from = isoMillis(text(a));
      const to = isoMillis(text(b));
      if (from === null || to === null) return UNKNOWN;
      const difference = to - from;
      return Decimal.fromInteger((difference - (difference % DAY_MS)) / DAY_MS);
    }
  }
}

/** The value of an expression. A malformed tree is `invalid` before any node runs. */
export function evaluate(expr: unknown, env: Env): Outcome {
  const problem = exprProblem(expr);
  if (problem) throw new FlowFault("invalid", problem.message);
  try {
    return walk(expr as Expr, env);
  } catch (error) {
    if (error instanceof DecimalOverflow) throw new FlowFault("overflow", error.message);
    throw error;
  }
}

/** A condition is yes, no or unknown. A number or text in its place is a fault, never «yes». */
export function condition(expr: unknown, env: Env): boolean | Unknown {
  return truth(evaluate(expr, env));
}
