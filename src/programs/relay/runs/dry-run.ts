import "server-only";
import { reserveOwner } from "@/shared/budget/budget";
import { interpret, type RunPlan } from "@/programs/relay/flows/interpret";
import { firedRows } from "@/programs/relay/flows/model";
import { lookupPort } from "@/programs/relay/flows/readers";
import { parseFlowDoc, walletSubject, type Problem } from "@/programs/relay/flows/schema";
import { reportRead } from "@/programs/relay/flows/store";

export type DryRun = { plan: RunPlan; rows: string[] } | { problems: readonly Problem[] } | "report_missing" | "owner_daily_limit" | "unavailable";

/**
 * The action `test`: the draft on one saved report with the real named queries, and nothing stored (02-decisions.md,
 * «Проверки без последствий»). It takes one unit of the owner pool; it has no write function to call (C-24, engine test 7).
 */
export async function dryRun(owner: string, draft: string, report: string): Promise<DryRun> {
  const parsed = parseFlowDoc(draft);
  if (!parsed.ok) return { problems: parsed.problems };
  const source = await reportRead(owner, report);
  if (!source) return "report_missing";
  const refused = await reserveOwner();
  if (refused) return refused === "unavailable" ? "unavailable" : "owner_daily_limit";
  const plan = await interpret(parsed.doc, { report: { id: source.id, chain: source.chain, address: source.address },
    subject: walletSubject(source.chain, source.address) }, { lookup: lookupPort(owner, null) });
  return { plan, rows: firedRows(parsed.doc, plan.trace) };
}
