import "server-only";
import { reserveRun } from "@/shared/budget/budget";
import { interpret } from "@/programs/relay/flows/interpret";
import { lookupPort } from "@/programs/relay/flows/readers";
import { parseFlowDoc, walletSubject } from "@/programs/relay/flows/schema";
import { commitSegment, flowVersion, reportRead } from "@/programs/relay/flows/store";
import type { RunState } from "@/programs/relay/flows/model";
import { segmentText } from "./segment";

export type StartRefusal = "not_live" | "report_missing" | "flow_daily_limit" | "evidence_mismatch" | "unavailable";
export type Started = { run: string; state: RunState | null; repeated: boolean };

/**
 * «Запустить политику» on a saved report (02-decisions.md «Исполнение», steps 1–4). The only file with the write function
 * of the engine: a dry run never reaches it (C-24). The live version is loaded and must still give its sum; one unit of the
 * pool `flows` is taken; the interpreter reads through the named queries of the version's own lists; one segment is
 * written with its journal row. The same key from the browser returns the first run and writes nothing twice.
 */
export async function startRun(owner: string, flow: string, report: string, key: string): Promise<Started | StartRefusal> {
  const version = await flowVersion(owner, flow, null);
  if (!version) return "not_live";
  if (!version.intact || version.body === null) return "evidence_mismatch";
  const parsed = parseFlowDoc(version.body);
  if (!parsed.ok) return "unavailable";
  const source = await reportRead(owner, report);
  if (!source) return "report_missing";
  const refused = await reserveRun();
  if (refused) return refused === "unavailable" ? "unavailable" : "flow_daily_limit";
  const run = crypto.randomUUID();
  const subject = walletSubject(source.chain, source.address);
  const started = new Date().toISOString();
  const plan = await interpret(parsed.doc, { report: { id: source.id, chain: source.chain, address: source.address }, subject },
    { lookup: lookupPort(owner, version.lists) });
  const text = segmentText(parsed.doc, plan, { run, key, flow: { id: flow, n: version.n, sha256: version.sha256 },
    report: source, subject, started, finished: new Date().toISOString() });
  const saved = await commitSegment(owner, run, flow, version.n, text);
  if (saved.state === "saved") return { run, state: plan.state, repeated: false };
  if (saved.state === "exists") return { run: saved.run, state: null, repeated: true };
  if (saved.state === "not_live" || saved.state === "not_found") return "not_live";
  return saved.state === "mismatch" ? "evidence_mismatch" : "unavailable";
}
