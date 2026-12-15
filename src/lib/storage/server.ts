import "server-only";
import { createClient } from "@supabase/supabase-js";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { RiskReport } from "@/lib/risk/types";

export function storageConfigured() { return !!(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY && process.env.SUPABASE_PUBLISHABLE_KEY); }
export function storageClient() {
  if (!storageConfigured()) throw new Error("Storage is not configured");
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
}
export async function requestOwner(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return null;
  const { data, error } = await storageClient().auth.getUser(token);
  return error ? null : data.user;
}
export function signReport(report: RiskReport): string | undefined {
  if (!storageConfigured()) return undefined;
  return createHmac("sha256", process.env.SUPABASE_SECRET_KEY!).update(JSON.stringify(report)).digest("hex");
}
export function verifyReport(report: RiskReport, signature: string): boolean {
  const expected = signReport(report);
  if (!expected || !/^[a-f0-9]{64}$/.test(signature)) return false;
  const age = Date.now() - Date.parse(report.generatedAt);
  return age >= -60_000 && age <= 30 * 60_000 && timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"));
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
