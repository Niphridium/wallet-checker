import "server-only";
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { ownerRefusal, type Identity, type OwnerAccess, type Refusal } from "@/lib/auth/second-factor";
import type { RiskReport } from "@/lib/risk/types";

export function storageConfigured() { return !!(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY && process.env.SUPABASE_PUBLISHABLE_KEY); }
export function storageClient() {
  if (!storageConfigured()) throw new Error("Storage is not configured");
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
}
/** The signed-in owner of this request at this access level, or why not (00-security.md, C-05 and C-36). */
export async function requestOwner(request: Request, access: OwnerAccess): Promise<{ id: string } | { refusal: Refusal }> {
  const token = request.headers.get("authorization")?.match(/^Bearer ([\w-]+\.([\w-]+)\.[\w-]+)$/);
  if (!token) return { refusal: "sign_in" };
  // Supabase Auth checks the signature and that the session still exists, and returns the user record as it is now.
  const { data, error } = await storageClient().auth.getUser(token[1]);
  if (error || !data.user) return { refusal: "sign_in" };
  let claims: Identity["claims"] | null = null;
  try {
    claims = JSON.parse(Buffer.from(token[2], "base64url").toString("utf8"));
  } catch { /* Refused below. */ }
  if (!claims || typeof claims !== "object") return { refusal: "sign_in" };
  const refusal = ownerRefusal({ user: data.user, claims }, access, Math.floor(Date.now() / 1000));
  // A changed factor also opens a high notice in «Входящие», one a day; core_notice writes its own journal row (C-36,
  // wave C2). The owner reads it once the factors are pinned again. The refusal stands whatever the notice does.
  if (refusal === "factor_changed") {
    try { await storageClient().rpc("core_notice", { p_owner: data.user.id, p_what: "factor_changed" }); } catch { /* Refused all the same. */ }
  }
  return refusal ? { refusal } : { id: data.user.id };
}
export function reportDigest(report: RiskReport) {
  return createHash("sha256").update(JSON.stringify(report)).digest("hex");
}
export async function saveReport(owner: string, report: RiskReport) {
  const db = storageClient();
  const { count, error: countError } = await db.from("wallet_reports").select("id", { count: "exact", head: true }).eq("owner_id", owner);
  if (countError) throw new Error("Storage read failed");
  if ((count ?? 0) >= 1000) throw new Error("Report limit reached");
  const digest = reportDigest(report);
  const { data, error } = await db.from("wallet_reports").insert({ owner_id: owner, chain: report.chain, address: report.address, report, digest, generated_at: report.generatedAt }).select("id").single();
  if (error) throw new Error("Report save failed");
  return data.id as string;
}
