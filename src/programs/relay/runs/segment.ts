/* The text of segment 0 of a manual run (02-decisions.md «Исполнение»; ADR-011). It holds a reference to the input with
   its stored sum, never a copy of the report; the path, the trace, the working document and the outcome. A text over
   16 KB is replaced by the record of the limit, so the run still exists and says why it holds nothing more. */
import type { RunPlan } from "@/programs/relay/flows/interpret";
import { firedRows, type SegmentBody } from "@/programs/relay/flows/model";
import type { FlowDoc } from "@/programs/relay/flows/schema";

export const SEGMENT_BYTES = 16 * 1024;

export type SegmentInput = {
  run: string; key: string; flow: { id: string; n: number; sha256: string };
  report: { id: string; chain: "tron" | "bitcoin"; address: string; sha256: string | null }; subject: string;
  started: string; finished: string;
};

export function segmentText(doc: FlowDoc, plan: RunPlan, input: SegmentInput): string {
  const { report } = input;
  const body: SegmentBody = {
    v: 1, run: input.run, seg: 0, key: input.key, prev: null, flow: input.flow,
    input: { report: { id: report.id, chain: report.chain, address: report.address }, subject: input.subject, sha256: report.sha256 },
    at: { started: input.started, finished: input.finished },
    state: plan.state, outcome: plan.outcome, quality: plan.quality, fault: plan.fault, path: plan.path, trace: plan.trace,
    rows: firedRows(doc, plan.trace), doc: plan.doc, fields: plan.fields,
  };
  const text = JSON.stringify(body);
  if (new TextEncoder().encode(text).length <= SEGMENT_BYTES) return text;
  return JSON.stringify({ ...body, state: "limit", outcome: null, quality: "partial", trace: [], rows: [], doc: {}, fields: null,
    path: [], fault: { code: "limit", step: null, message: `the segment is over ${SEGMENT_BYTES / 1024} KB` } } satisfies SegmentBody);
}

/** A segment text read back; null when it is not the object this file writes. */
export function readSegment(text: string): SegmentBody | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) && (value as { v?: unknown }).v === 1 ? value as SegmentBody : null;
  } catch {
    return null;
  }
}
