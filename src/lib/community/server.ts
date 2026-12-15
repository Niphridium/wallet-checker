import "server-only";
import { z } from "zod";
import { storageClient } from "@/lib/storage/server";
import { serviceLookup } from "@/lib/sources/services";
import { checkTronTx, TX_HASH_RE } from "./tron-tx";
import { CATEGORIES, REJECT_CODES, SEVERITIES, type CommunitySeverity, type CommunitySignal, type PublicReport, type TxCheck } from "./types";

export const LIMITS = { perDay: 3, perWeek: 10, minAccountAgeH: 24, maxTx: 5, maxUrls: 5 };

export const submitSchema = z.object({
  address: z.string().regex(/^T[1-9A-HJ-NP-Za-km-z]{33}$/),
  category: z.enum(CATEGORIES),
  severitySuggested: z.enum(SEVERITIES).optional(),
  title: z.string().trim().min(10).max(140),
  description: z.string().trim().min(80).max(5000),
  incidentAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
  amountLostUsd: z.number().nonnegative().max(1e10).optional(),
  txHashes: z.array(z.string().trim().regex(TX_HASH_RE)).min(1).max(LIMITS.maxTx),
  scamUrls: z.array(z.string().trim().url().max(500)).max(LIMITS.maxUrls).default([]),
  truthful: z.literal(true),
});
export type SubmitInput = z.infer<typeof submitSchema>;

/** Спам «вернём ваши деньги» и контакты в тексте — главный мусор открытых форм (опыт BitcoinAbuse). */
const SPAM_RE = /(recover(y)?\s+(your\s+)?(funds|crypto|money)|fund[s]?\s+recovery|hacker\s+for\s+hire|contact\s+(our\s+)?agent|вернем?\s+(ваши|деньги|средства)|возврат\s+средств\s+за|whatsapp|wa\.me\/|t\.me\/|telegram\s*:?\s*@)/i;
/** Персональные данные людей в тексте не храним: телефоны и e-mail. */
const PII_RE = /(\+?\d[\d\s().-]{9,}\d)|([\w.+-]+@[\w-]+\.[\w.]+)/;

export function screenText(input: Pick<SubmitInput, "title" | "description">): "spam" | "pii" | null {
  const text = `${input.title}\n${input.description}`;
  if (SPAM_RE.test(text)) return "spam";
  if (PII_RE.test(text)) return "pii";
  return null;
}

export async function isModerator(userId: string): Promise<"moderator" | "admin" | null> {
  const { data } = await storageClient().from("community_moderators").select("role").eq("user_id", userId).maybeSingle();
  return (data?.role as "moderator" | "admin") ?? null;
}

export type SubmitResult =
  | { ok: true; publicId: string; status: "pending_review" | "rejected_auto"; reason?: string; txs: TxCheck[] }
  | { ok: false; code: "too_young" | "limit" | "duplicate" | "pii" | "storage"; existing?: string };

export async function submitReport(user: { id: string; created_at?: string }, input: SubmitInput): Promise<SubmitResult> {
  const db = storageClient();
  if (user.created_at && Date.now() - Date.parse(user.created_at) < LIMITS.minAccountAgeH * 3600_000) return { ok: false, code: "too_young" };

  const since = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const [day, week, dup] = await Promise.all([
    db.from("community_reports").select("id", { count: "exact", head: true }).eq("reporter_id", user.id).gte("created_at", since(24)),
    db.from("community_reports").select("id", { count: "exact", head: true }).eq("reporter_id", user.id).gte("created_at", since(24 * 7)),
    db.from("community_reports").select("public_id").eq("reporter_id", user.id).eq("chain", "tron").eq("address", input.address).maybeSingle(),
  ]);
  if (day.error || week.error) return { ok: false, code: "storage" };
  if (dup.data) return { ok: false, code: "duplicate", existing: dup.data.public_id };
  if ((day.count ?? 0) >= LIMITS.perDay || (week.count ?? 0) >= LIMITS.perWeek) return { ok: false, code: "limit" };

  const screened = screenText(input);
  if (screened === "pii") return { ok: false, code: "pii" };

  const hashes = [...new Set(input.txHashes.map((h) => h.replace(/^0x/, "").toLowerCase()))];
  const txs: TxCheck[] = [];
  for (const h of hashes) txs.push(await checkTronTx(h, input.address)); // последовательно: бережём лимит TronGrid

  // tx уже приложен к отчёту другого пользователя — возможная фабрикация, решает модератор
  const { data: reused } = await db.from("community_evidence").select("tx_hash, community_reports!inner(reporter_id)").in("tx_hash", hashes).neq("community_reports.reporter_id", user.id);

  let reason: string | undefined;
  if (screened === "spam") reason = "spam_recovery";
  else if (!txs.some((t) => t.status === "ok" || (t.status === "failed" && !t.token))) reason = txs.every((t) => t.status === "not_found") ? "tx_not_found" : "tx_unrelated";
  const status = reason ? "rejected_auto" : "pending_review";

  const { data: row, error } = await db.from("community_reports").insert({
    chain: "tron",
    address: input.address,
    reporter_id: user.id,
    status,
    category: input.category,
    severity_suggested: input.severitySuggested ?? null,
    title: input.title,
    description: input.description,
    incident_at: input.incidentAt || null,
    amount_lost_usd: input.amountLostUsd ?? null,
    scam_urls: input.scamUrls,
    protected_address: serviceLookup(input.address, "tron").length > 0,
    auto_reason: reason ?? (reused?.length ? "tx_reused" : null),
  }).select("id, public_id").single();
  if (error || !row) return { ok: false, code: "storage" };

  await db.from("community_evidence").insert([
    ...txs.map((t) => ({ report_id: row.id, kind: "tx", tx_hash: t.txHash, onchain_status: t.status, onchain: t })),
    ...input.scamUrls.map((url) => ({ report_id: row.id, kind: "url", url })),
  ]);
  await db.from("community_actions").insert({ report_id: row.id, actor_id: user.id, action: "submit", to_status: status, reason_code: reason ?? null });
  return { ok: true, publicId: row.public_id, status, reason, txs };
}

const SEV_RANK: Record<CommunitySeverity, number> = { critical: 4, high: 3, medium: 2, low: 1 };

/** Публичный сигнал по адресу: только verified и disputed. */
export async function communitySignal(address: string): Promise<CommunitySignal | null> {
  const db = storageClient();
  const { data, error } = await db
    .from("community_reports")
    .select("public_id,status,category,severity,title,description,incident_at,verified_at,community_evidence(kind,tx_hash,onchain_status,onchain)")
    .eq("chain", "tron").eq("address", address).in("status", ["verified", "disputed"])
    .order("verified_at", { ascending: false }).limit(20);
  if (error) return null;
  const reports: PublicReport[] = (data ?? []).map((r) => ({
    publicId: r.public_id,
    status: r.status as PublicReport["status"],
    category: r.category,
    severity: r.severity ?? "low",
    title: r.title,
    description: r.description,
    incidentAt: r.incident_at ?? undefined,
    verifiedAt: r.verified_at,
    txs: (r.community_evidence ?? [])
      .filter((e: { kind: string; onchain_status: string }) => e.kind === "tx" && e.onchain_status === "ok")
      .map((e: { onchain: TxCheck }) => ({ txHash: e.onchain.txHash, token: e.onchain.token, amount: e.onchain.amount, time: e.onchain.time, role: e.onchain.role })),
  }));
  const verified = reports.filter((r) => r.status === "verified");
  return {
    address,
    verified: verified.length,
    disputed: reports.length - verified.length,
    maxSeverity: reports.map((r) => r.severity).sort((a, b) => SEV_RANK[b] - SEV_RANK[a])[0],
    categories: [...new Set(reports.map((r) => r.category))],
    lastVerifiedAt: verified[0]?.verifiedAt,
    reports,
  };
}

/* ------------------------------ модерация ------------------------------ */

export const moderateSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("verify"), id: z.string().uuid(), severity: z.enum(SEVERITIES), note: z.string().max(1000).optional() }),
  z.object({ action: z.literal("reject"), id: z.string().uuid(), code: z.enum(REJECT_CODES), note: z.string().max(1000).optional() }),
  z.object({ action: z.literal("needs_info"), id: z.string().uuid(), note: z.string().min(5).max(1000) }),
  z.object({ action: z.literal("retract"), id: z.string().uuid(), note: z.string().min(5).max(1000) }),
]);
export type ModerateInput = z.infer<typeof moderateSchema>;

const ALLOWED: Record<ModerateInput["action"], string[]> = {
  verify: ["pending_review", "needs_info", "rejected_auto", "disputed"],
  reject: ["pending_review", "needs_info", "rejected_auto"],
  needs_info: ["pending_review"],
  retract: ["verified", "disputed"],
};
const TARGET: Record<ModerateInput["action"], string> = { verify: "verified", reject: "rejected", needs_info: "needs_info", retract: "retracted" };

export async function moderationQueue() {
  const { data, error } = await storageClient()
    .from("community_reports")
    .select("id,public_id,address,status,category,severity_suggested,title,description,amount_lost_usd,incident_at,scam_urls,protected_address,auto_reason,reporter_id,created_at,community_evidence(kind,tx_hash,url,onchain_status,onchain)")
    .in("status", ["pending_review", "needs_info", "rejected_auto", "disputed"])
    .order("created_at", { ascending: true }).limit(100);
  if (error) throw new Error("queue read failed");
  return data;
}

export async function moderate(actor: { id: string; role: "moderator" | "admin" }, input: ModerateInput) {
  const db = storageClient();
  const { data: r } = await db.from("community_reports").select("id,status,reporter_id,protected_address,severity").eq("id", input.id).maybeSingle();
  if (!r) return { ok: false as const, error: "not_found" };
  if (r.reporter_id === actor.id) return { ok: false as const, error: "own_report" };
  if (!ALLOWED[input.action].includes(r.status)) return { ok: false as const, error: "bad_transition" };
  // адрес биржи/сервиса или тяжёлая метка — только админ
  const sensitive = r.protected_address || (input.action === "verify" && (input.severity === "critical" || input.severity === "high"));
  if (sensitive && actor.role !== "admin") return { ok: false as const, error: "admin_required" };

  const to = TARGET[input.action];
  const patch: Record<string, unknown> = { status: to, moderator_note: input.note ?? null };
  if (input.action === "verify") Object.assign(patch, { severity: input.severity, verified_at: new Date().toISOString(), verified_by: actor.id, rejection_code: null });
  if (input.action === "reject") patch.rejection_code = input.code;
  const { error } = await db.from("community_reports").update(patch).eq("id", r.id).eq("status", r.status);
  if (error) return { ok: false as const, error: "storage" };
  await db.from("community_actions").insert({ report_id: r.id, actor_id: actor.id, action: input.action, from_status: r.status, to_status: to, reason_code: input.action === "reject" ? input.code : null, note: input.note ?? null });
  return { ok: true as const, status: to };
}

/** Мои отчёты (любой статус) — для кабинета автора. */
export async function myReports(userId: string) {
  const { data } = await storageClient().from("community_reports").select("public_id,address,status,category,title,auto_reason,rejection_code,moderator_note,created_at").eq("reporter_id", userId).order("created_at", { ascending: false }).limit(50);
  return data ?? [];
}
