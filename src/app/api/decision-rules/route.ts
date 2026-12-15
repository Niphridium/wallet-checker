import { z } from "zod";
import { caseBody, caseRequest, caseResponse } from "@/lib/cases/server";
import { readSavedRiskSnapshot } from "@/lib/reports/server";
import { compareRules, decisionFacts, runRules, sameRules, validRules, type RuleSet, type RuleVersion } from "@/lib/risk/decision-rules";
import { storageClient } from "@/lib/storage/server";

const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), id: z.uuid(), title: z.string().trim().min(1).max(80), rules: z.custom<RuleSet>(validRules) }).strict(),
  z.object({ action: z.literal("compare"), before: z.uuid(), after: z.uuid() }).strict(),
  z.object({ action: z.literal("assign"), version: z.uuid(), report: z.uuid(), email: z.email().max(254).nullable() }).strict(),
  z.object({ action: z.literal("resolve"), id: z.uuid(), decision: z.enum(["cleared", "escalated"]), note: z.string().trim().min(1).max(1000) }).strict(),
]);
const versionFields = "id,title,rules,created_at";

export async function GET(request: Request) {
  return caseRequest(request, async owner => {
    const db = storageClient();
    if (new URL(request.url).searchParams.get("view") === "tasks") {
      const page = z.coerce.number().int().min(0).max(10000).safeParse(new URL(request.url).searchParams.get("page") ?? 0);
      if (!page.success) return caseResponse({ error: "invalid" }, 400);
      const start = page.data * 20;
      const { data, error } = await db.from("wallet_rule_tasks").select("id,owner_id,reviewer_id,created_at,decision,decision_note,decided_at,evidence")
        .or(`owner_id.eq.${owner},reviewer_id.eq.${owner}`).order("decided_at", { nullsFirst: true, ascending: false })
        .order("created_at", { ascending: false }).order("id").range(start, start + 20);
      if (error) throw error;
      return caseResponse({ tasks: data.slice(0, 20), more: data.length > 20 });
    }
    const { data, error } = await db.from("wallet_rule_versions").select(versionFields).eq("owner_id", owner)
      .order("created_at", { ascending: false }).limit(100);
    if (error) throw error;
    return caseResponse({ versions: data });
  });
}

export async function POST(request: Request) {
  return caseRequest(request, async owner => {
    const parsed = input.safeParse(await caseBody(request));
    if (!parsed.success) return caseResponse({ error: "invalid" }, 400);
    const body = parsed.data;
    const db = storageClient();
    if (body.action === "save") {
      const { error } = await db.from("wallet_rule_versions").insert({ id: body.id, owner_id: owner, title: body.title, rules: body.rules });
      if (error && error.code !== "23505") throw error;
      const { data, error: readError } = await db.from("wallet_rule_versions").select(versionFields).eq("owner_id", owner).eq("id", body.id).maybeSingle();
      if (readError) throw readError;
      if (!data || data.title !== body.title || !sameRules(data.rules, body.rules)) return caseResponse({ error: "conflict" }, 409);
      return caseResponse({ version: data });
    }
    if (body.action === "resolve") {
      const { data, error } = await db.from("wallet_rule_tasks").update({ decision: body.decision, decision_note: body.note, decided_at: new Date().toISOString() })
        .eq("id", body.id).eq("reviewer_id", owner).is("decision", null).select("id").maybeSingle();
      if (error) throw error;
      if (data) return caseResponse({ id: data.id });
      const previous = await db.from("wallet_rule_tasks").select("decision,decision_note").eq("id", body.id).eq("reviewer_id", owner).maybeSingle();
      if (previous.error) throw previous.error;
      return previous.data?.decision === body.decision && previous.data.decision_note === body.note ? caseResponse({ id: body.id }) : caseResponse({ error: "conflict" }, 409);
    }
    const ids = body.action === "compare" ? [body.before, body.after] : [body.version];
    const versions = await db.from("wallet_rule_versions").select(versionFields).eq("owner_id", owner).in("id", ids);
    if (versions.error) throw versions.error;
    const byId = new Map((versions.data as RuleVersion[]).map(v => [v.id, v]));
    if (ids.some(id => !byId.has(id))) return caseResponse({ error: "not_found" }, 404);
    if (body.action === "compare") {
      if (body.before === body.after) return caseResponse({ error: "invalid" }, 400);
      const { data, error } = await db.from("wallet_rule_inputs").select("id,chain,address,generated_at,score,highFlags,counterparties")
        .eq("owner_id", owner).order("generated_at", { ascending: false }).order("id").limit(1000);
      if (error) throw error;
      return caseResponse({ rows: compareRules(byId.get(body.before)!.rules, byId.get(body.after)!.rules, data) });
    }
    const version = byId.get(body.version)!;
    const snapshot = await readSavedRiskSnapshot(owner, body.report);
    if (!snapshot) return caseResponse({ error: "not_found" }, 404);
    const trial = runRules(version.rules, decisionFacts(snapshot.report));
    if (trial.hit === false) return caseResponse({ error: "no_match" }, 409);
    const { data, error } = await db.rpc("assign_wallet_rule_task", { p_owner: owner, p_report: snapshot.id, p_version: version.id,
      p_email: body.email, p_evidence: { title: version.title, chain: snapshot.report.chain, address: snapshot.report.address,
        digest: snapshot.digest, match: version.rules.match, trial } });
    if (error) throw error;
    return data ? caseResponse({ id: data }) : caseResponse({ error: "assignment" }, 409);
  });
}
