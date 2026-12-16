import "server-only";
import { createHash } from "node:crypto";
import { storageClient } from "@/lib/storage/server";
import type { RunEnd, RunEvidence, RunProof, RunQuality } from "./run";

/* The loader of the evidence kind `run`: flow_run_read (20261217040000_relay_flows.sql). The database answers whether
   every sum holds; this file checks them again on the exact texts before a case version names the run or a package
   carries it, so a changed row is never given out as proof. The core reads the segment text as data: it shares the
   format with Relay through the database, not through an import. */

type Stored = {
  run: string; sha256: string | null; intact: boolean;
  flow: { id: string; name: string; n: number; sha256: string; approval: "self" | null; intact: boolean; body: string | null };
  segments: { seg: number; sha256: string; prev: string | null; body: string; intact: boolean }[];
};

async function stored(owner: string, run: string): Promise<Stored | null> {
  const { data, error } = await storageClient().rpc("flow_run_read", { p_owner: owner, p_run: run, p_with_version: true });
  if (error) throw error;
  return data as Stored | null;
}

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** Every text gives its sum, the segments follow each other, and the version's text is the one they name. */
function holds(read: Stored): read is Stored & { sha256: string; flow: { body: string } } {
  if (!read.intact || !read.flow.intact || read.flow.body === null || sha(read.flow.body) !== read.flow.sha256) return false;
  let prev: string | null = null;
  const chained = read.segments.length > 0 && read.segments.every((segment, index) => {
    const ok = segment.seg === index && segment.prev === prev && sha(segment.body) === segment.sha256;
    prev = segment.sha256;
    return ok;
  });
  return chained && read.sha256 === prev;
}

type Facts = {
  run: string; seg: number; flow: { id: string; n: number; sha256: string };
  input: { report: { chain: "tron" | "bitcoin"; address: string } };
  at: { started: string; finished: string };
  state: RunEnd; outcome: string | null; quality: RunQuality; rows: string[];
};

/** The facts of a segment text that an evidence item repeats; null when the text is not a segment of this format. */
function facts(text: string): Facts | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const body = value as Partial<Facts> | null;
  const report = body?.input?.report;
  const ok = !!body && typeof body.run === "string" && Number.isSafeInteger(body.seg) && typeof body.flow?.sha256 === "string"
    && (report?.chain === "tron" || report?.chain === "bitcoin") && typeof report.address === "string"
    && typeof body.at?.started === "string" && typeof body.at.finished === "string"
    && (body.state === "succeeded" || body.state === "failed" || body.state === "limit")
    && (body.outcome === null || typeof body.outcome === "string") && (body.quality === "complete" || body.quality === "partial")
    && Array.isArray(body.rows) && body.rows.every(row => typeof row === "string");
  return ok ? body as Facts : null;
}

/** What a case version keeps of one run of the owner; `mismatch` when a sum does not hold (C-22). */
export async function runEvidence(owner: string, id: string): Promise<RunEvidence | "not_found" | "mismatch"> {
  const read = await stored(owner, id);
  if (!read) return "not_found";
  if (!holds(read)) return "mismatch";
  const first = facts(read.segments[0].body), last = facts(read.segments.at(-1)!.body);
  if (!first || !last || first.run !== id || last.run !== id || last.flow.sha256 !== read.flow.sha256) return "mismatch";
  const { flow } = read;
  return {
    kind: "run", id, sha256: read.sha256, addedAt: new Date().toISOString(),
    chain: first.input.report.chain, address: first.input.report.address,
    scheme: { id: flow.id, name: flow.name, n: flow.n, sha256: flow.sha256, approval: flow.approval },
    state: last.state, outcome: last.outcome, quality: last.quality, rows: last.rows,
    startedAt: first.at.started, finishedAt: last.at.finished,
  };
}

/**
 * The proof file for the runs a case version cites: the exact texts whose sums the version names. A run that no longer
 * gives those sums stops the package (RangeError `package_evidence`), as a changed version text does.
 */
export async function runProof(owner: string, items: readonly RunEvidence[]): Promise<RunProof> {
  const proof: RunProof = { runs: [], versions: [] };
  for (const item of items) {
    const read = await stored(owner, item.id);
    if (!read || !holds(read) || read.sha256 !== item.sha256 || read.flow.id !== item.scheme.id || read.flow.n !== item.scheme.n
      || read.flow.sha256 !== item.scheme.sha256) throw new RangeError("package_evidence");
    proof.runs.push({ id: item.id, segments: read.segments.map(({ seg, sha256, prev, body }) => ({ seg, sha256, prev, text: body })) });
    if (!proof.versions.some(version => version.flow === read.flow.id && version.n === read.flow.n)) {
      proof.versions.push({ flow: read.flow.id, n: read.flow.n, sha256: read.flow.sha256, text: read.flow.body });
    }
  }
  return proof;
}
