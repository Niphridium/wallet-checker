/**
 * Reading a market file before it is stored (03-market.md «Данные», «Отказы и откат»; C-19, C-12, C-14, C-38). Pure: the
 * bytes and the sum the owner pasted in, a checked bundle or a refusal code out. Nothing here stores or sends anything.
 *
 * Order: size before anything (413), then the sum, then bytes and lines, then each line as canonical JSON, the header,
 * every situation, the selection and the counters. The first problem refuses the whole file; no partial import exists.
 */
import { createHash } from "node:crypto";
import type { z } from "@/lib/zod";
import {
  BUNDLE_LIMITS, CONTRACT, SELECTION_V1, SIGNAL_LIMITS, bundleHeader, bundleSituation, compactMinute, situationParts,
  type BundleHeader, type BundleSituation,
} from "./contract";

export type RefusalCode =
  | "too_large" // over 1 MiB: refused before parsing
  | "digest_format" // the sum from the terminal is missing or not 64 hex digits
  | "digest_mismatch" // the bytes are not the ones the sum was printed for
  | "bad_bytes" // a byte other than printable ASCII and LF
  | "line_breaks" // an empty line, or the last line without LF
  | "too_many_lines" // more than the header and 45 situations
  | "line_too_large" // a line over 12 KiB
  | "not_json" // a line is not one JSON object written as JSON.stringify writes it
  | "unknown_contract" // the header names another format
  | "unknown_field" // a field the format does not know, `notes` included
  | "bad_value" // a value outside its pattern, list or range
  | "unknown_rule" // a situation names a rule the header does not, or a mark a rule its situation does not
  | "data_kind" // synthetic data without the basis `synthetic` and a `syn-` venue, or public data with them
  | "period" // the period, the export time, a gap or a situation's end outside what the format allows
  | "situation" // id, times, rules, coverage, series or marks of one situation disagree
  | "partial_high" // incomplete data with severity high
  | "selection" // over 45 lines, 10 high or 40 low and medium; ranks out of order; a random line that is not low
  | "counts"; // the header counters disagree with the lines

export type BundleRefusal = { ok: false; status: 400 | 413; code: RefusalCode; line?: number; path?: string };
/** One situation line: its number in the file (the header is line 1), exact text without LF, and the SHA-256 of that text. */
export type BundleItem = { line: number; text: string; sha256: string; situation: BundleSituation };
export type Bundle = { ok: true; sha256: string; header: BundleHeader; items: BundleItem[] };

function refuse(code: RefusalCode, line?: number, path?: string): BundleRefusal {
  return { ok: false, status: code === "too_large" ? 413 : 400, code, ...(line === undefined ? {} : { line }), ...(path === undefined ? {} : { path }) };
}

export const sha256Hex = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");
const minutesOf = (time: string) => Date.parse(time) / 60_000;

/** The object a line holds, if the line is exactly JSON.stringify of it: no spaces, no repeated or escaped-twice key. */
function canonicalObject(line: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(line);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    return JSON.stringify(value) === line ? (value as Record<string, unknown>) : null;
  } catch {
    return null; // not JSON, or too deep to write back
  }
}

function schemaRefusal(error: z.ZodError, line: number): BundleRefusal {
  for (const issue of error.issues) {
    if (issue.code === "unrecognized_keys") return refuse("unknown_field", line, [...issue.path, issue.keys[0]].map(String).join("."));
  }
  return refuse("bad_value", line, error.issues[0].path.map(String).join("."));
}

function headerRefusal(header: BundleHeader): BundleRefusal | null {
  const synthetic = header.dataKind === "synthetic";
  if (synthetic !== (header.basis === "synthetic") || synthetic !== header.venue.startsWith("syn-")) return refuse("data_kind", 1, "dataKind");
  const from = minutesOf(header.observedFrom), until = minutesOf(header.observedUntil);
  if (until <= from || until - from > BUNDLE_LIMITS.periodDays * 24 * 60) return refuse("period", 1, "observedUntil");
  if (Date.parse(header.exportedAt) < Date.parse(header.observedUntil)) return refuse("period", 1, "exportedAt");
  for (const [index, gap] of header.gaps.entries()) {
    if (minutesOf(gap.from) >= minutesOf(gap.to) || minutesOf(gap.from) < from || minutesOf(gap.to) > until) return refuse("period", 1, `gaps.${index}`);
  }
  if (new Set(header.rules.map(rule => rule.code)).size !== header.rules.length) return refuse("bad_value", 1, "rules");
  if (JSON.stringify(header.counts).length > BUNDLE_LIMITS.countsText) return refuse("counts", 1, "counts");
  return null;
}

function situationRefusal(header: BundleHeader, named: ReadonlySet<string>, situation: BundleSituation, line: number): BundleRefusal | null {
  const bad = (path: string) => refuse("situation", line, path);
  const { id, minutes, rules, coverage, promote, series, marks } = situation;
  const { venue, minute } = situationParts(id);
  if (venue !== header.venue || minute !== compactMinute(situation.start)) return bad("id");
  const start = minutesOf(situation.start), end = minutesOf(situation.end), peak = minutesOf(situation.peak);
  if (end - start !== minutes) return bad("minutes");
  if (peak < start || peak >= end) return bad("peak");
  if (minutesOf(situation.detectedAt) < start || Date.parse(situation.detectedAt) > Date.parse(header.exportedAt)) return bad("detectedAt");
  if (end <= minutesOf(header.observedFrom) || end > minutesOf(header.observedUntil) - SELECTION_V1.settleMinutes) return refuse("period", line, "end");

  const codes = rules.map(rule => rule.code);
  if (new Set(codes).size !== codes.length) return bad("rules");
  for (const [index, rule] of rules.entries()) {
    if (!named.has(rule.code)) return refuse("unknown_rule", line, `rules.${index}.code`);
    if (rule.minutes > minutes) return bad(`rules.${index}.minutes`);
  }

  if (new Set(coverage.notes).size !== coverage.notes.length || (coverage.state === "complete") !== (coverage.notes.length === 0)) return bad("coverage");
  if (coverage.state === "partial" && promote.severity === "high") return refuse("partial_high", line, "promote.severity");

  const points = series.o.length;
  if ([series.h, series.l, series.c, series.v].some(list => list.length !== points)) return bad("series");
  const first = minutesOf(series.from), margin = BUNDLE_LIMITS.seriesMargin;
  if (first > start || first + points < end || first < start - margin || first + points > end + margin) return bad("series.from");

  const fired = new Map<string, number>(), seen = new Set<string>();
  for (const [index, mark] of marks.entries()) {
    if (!codes.includes(mark.code)) return refuse("unknown_rule", line, `marks.${index}.code`);
    const at = first + mark.i;
    if (mark.i >= points || at < start || at >= end || seen.has(`${mark.i}:${mark.code}`)) return bad(`marks.${index}`);
    seen.add(`${mark.i}:${mark.code}`);
    fired.set(mark.code, (fired.get(mark.code) ?? 0) + 1);
  }
  if (rules.some(rule => fired.get(rule.code) !== rule.minutes)) return bad("marks");
  return null;
}

/**
 * The composition that selection version 1 promises and the core's daily reserve allows: lines in rank order, ranked
 * before random, at most 40 ranked (10 high, 35 low and medium) and 5 random lines of severity low. So a file never holds
 * more than 45 lines, 10 high, or 40 low and medium together (SIGNAL_LIMITS; C-14, C-38).
 */
export function selectionRefusal(situations: readonly Pick<BundleSituation, "promote">[]): BundleRefusal | null {
  if (situations.length > SIGNAL_LIMITS.total) return refuse("selection", SIGNAL_LIMITS.total + 2, "promote");
  let ranked = 0, sample = 0, high = 0, rankedLowMedium = 0, lowMedium = 0;
  for (const [index, { promote }] of situations.entries()) {
    const line = index + 2;
    if (promote.rank !== index + 1) return refuse("selection", line, "promote.rank");
    if (promote.reason === "ranked") {
      if (sample > 0) return refuse("selection", line, "promote.reason");
      ranked += 1;
      if (promote.severity === "high") high += 1;
      else rankedLowMedium += 1;
    } else {
      if (promote.severity !== "low") return refuse("selection", line, "promote.severity");
      sample += 1;
    }
    if (promote.severity !== "high") lowMedium += 1;
    if (ranked > SELECTION_V1.ranked || sample > SELECTION_V1.sample || high > SIGNAL_LIMITS.high
      || rankedLowMedium > SELECTION_V1.rankedLowMedium || lowMedium > SIGNAL_LIMITS.lowMedium) return refuse("selection", line, "promote");
  }
  return null;
}

/**
 * All situations = selected lines + the ones not selected; the pairs add up to all; every line's pair is counted, with room
 * for its lines: all of them, and the ranked ones by severity (a random line is low in the file whatever the engine said).
 */
function countsRefusal(header: BundleHeader, items: readonly BundleItem[]): BundleRefusal | null {
  const { situations, notSelected, pairs } = header.counts;
  if (situations !== items.length + notSelected.low + notSelected.below_cut + notSelected.open_not_settled) return refuse("counts", 1, "counts.situations");
  const counted = new Map(pairs.map(pair => [pair.symbol, pair]));
  if (counted.size !== pairs.length) return refuse("counts", 1, "counts.pairs");
  if (pairs.reduce((sum, pair) => sum + pair.high + pair.medium + pair.low, 0) !== situations) return refuse("counts", 1, "counts.pairs");
  const used = new Map<string, { high: number; medium: number; low: number; all: number }>();
  for (const { line, situation } of items) {
    const { symbol } = situationParts(situation.id);
    const pair = counted.get(symbol);
    if (!pair) return refuse("counts", line, "id");
    const tally = used.get(symbol) ?? { high: 0, medium: 0, low: 0, all: 0 };
    used.set(symbol, tally);
    tally.all += 1;
    if (situation.promote.reason === "ranked") tally[situation.promote.severity] += 1;
    if (tally.all > pair.high + pair.medium + pair.low || tally.high > pair.high || tally.medium > pair.medium || tally.low > pair.low) {
      return refuse("counts", line, "counts.pairs");
    }
  }
  return null;
}

/**
 * Checks one uploaded file. `digest` is the value of `X-Bundle-Sha256`: the sum the export script printed and the owner
 * pasted (ADR-021); case and surrounding spaces do not matter.
 */
export function readBundle(body: Uint8Array, digest: string | null | undefined): Bundle | BundleRefusal {
  if (body.byteLength > BUNDLE_LIMITS.bytes) return refuse("too_large");
  const claimed = (digest ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(claimed)) return refuse("digest_format");
  const sha256 = sha256Hex(body);
  if (sha256 !== claimed) return refuse("digest_mismatch");
  if (body.some(byte => byte !== 0x0a && (byte < 0x20 || byte > 0x7e))) return refuse("bad_bytes");

  const text = new TextDecoder().decode(body);
  if (!text.endsWith("\n")) return refuse("line_breaks");
  const lines = text.slice(0, -1).split("\n");
  if (lines.length > BUNDLE_LIMITS.lines) return refuse("too_many_lines");
  const values: Record<string, unknown>[] = [];
  for (const [index, line] of lines.entries()) {
    if (line === "") return refuse("line_breaks", index + 1);
    if (line.length > BUNDLE_LIMITS.lineBytes) return refuse("line_too_large", index + 1);
    const value = canonicalObject(line);
    if (!value) return refuse("not_json", index + 1);
    values.push(value);
  }

  if (values[0].contract !== CONTRACT) return refuse("unknown_contract", 1, "contract");
  const head = bundleHeader.safeParse(values[0]);
  if (!head.success) return schemaRefusal(head.error, 1);
  const header = head.data;
  const problem = headerRefusal(header);
  if (problem) return problem;

  const named = new Set(header.rules.map(rule => rule.code));
  const items: BundleItem[] = [], ids = new Set<string>();
  for (let line = 2; line <= lines.length; line += 1) {
    const parsed = bundleSituation.safeParse(values[line - 1]);
    if (!parsed.success) return schemaRefusal(parsed.error, line);
    const situation = parsed.data;
    const wrong = situationRefusal(header, named, situation, line);
    if (wrong) return wrong;
    if (ids.has(situation.id)) return refuse("situation", line, "id");
    ids.add(situation.id);
    items.push({ line, text: lines[line - 1], sha256: sha256Hex(lines[line - 1]), situation });
  }
  return selectionRefusal(items.map(item => item.situation)) ?? countsRefusal(header, items) ?? { ok: true, sha256, header, items };
}
