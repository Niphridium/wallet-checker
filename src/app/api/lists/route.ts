import { CHAINS } from "@/lib/chains/chain";
import { z } from "zod";
import { validateAddress } from "@/lib/chains/address";
import { parsePersonalCsv } from "@/lib/lists/csv";
import { personalCategories, personalLimits, type PersonalEntry } from "@/lib/lists/model";
import { clientIp, rateLimit, LIMITS } from "@/lib/rate-limit";
import { ownerRoute } from "@/lib/api/owner-route";
import { storageClient } from "@/lib/storage/server";

const columns = "id,chain,address,category,label,reason,source,updated_at,valid_until";
const paging = z.object({
  page: z.coerce.number().int().min(0).max(250),
  q: z.string().trim().max(120).default(""),
  chain: z.enum(["all", ...CHAINS]).default("all"),
  category: z.enum(["all", ...personalCategories]).default("all"),
});
const fields = z.object({
  category: z.enum(personalCategories),
  valid_until: z.iso.date().nullable().optional(),
  label: z.string().trim().min(1).max(personalLimits.label),
  reason: z.string().trim().max(personalLimits.reason).default(""),
  source: z.string().trim().max(personalLimits.source).default(""),
});
const updatedAt = z.iso.datetime({ offset: true });
const bodyInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add"), address: z.string().trim().min(1).max(100), fields }),
  z.object({ action: z.literal("edit"), id: z.uuid(), updatedAt, fields }),
  z.object({ action: z.literal("remove"), id: z.uuid(), updatedAt: updatedAt.optional() }),
  z.object({ action: z.enum(["preview", "import"]), csv: z.string().max(personalLimits.csv) }),
]);

function response(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store", ...headers } });
}

export async function GET(request: Request) {
  return ownerRoute(request, "/api/lists", owner => readEntries(request, owner));
}

async function readEntries(request: Request, owner: string) {
  const params = new URL(request.url).searchParams;
  const entry = params.get("entry");
  const db = storageClient();

  if (params.has("page") && entry === null) {
    const parsed = paging.safeParse(Object.fromEntries(params));
    if (!parsed.success) return response({ error: "invalid_input" }, 400);
    const { page, q, chain, category } = parsed.data;
    const list = db.rpc("list_wallet_personal_addresses_v2", {
      p_owner: owner, p_chain: chain === "all" ? null : chain,
      p_category: category === "all" ? null : category, p_query: q || null, p_offset: page * personalLimits.page,
    });
    const countEntries = (category: typeof personalCategories[number]) => db.from("wallet_personal_addresses")
      .select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("active", true).eq("category", category);
    const [{ data, error }, counts] = await Promise.all([list, params.get("counts") === "1"
      ? Promise.all(personalCategories.map(countEntries)) : undefined]);
    if (error) return response({ error: "unavailable" }, 503);
    const totals = counts?.every(item => !item.error && item.count !== null)
      ? Object.fromEntries(personalCategories.map((key, index) => [key, counts[index].count])) : undefined;
    const rows = data as (PersonalEntry & { total: number })[];
    return response({ counts: totals, rows: rows.slice(0, personalLimits.page), total: Number(rows[0]?.total ?? 0), more: rows.length > personalLimits.page });
  }

  if (entry !== null && !z.uuid().safeParse(entry).success) return response({ error: "invalid_input" }, 400);
  const query = db.from("wallet_personal_addresses").select(columns).eq("owner_id", owner).eq("active", true);
  const { data, error } = await (entry ? query.eq("id", entry) : query.order("updated_at", { ascending: false }).limit(5000));
  return error ? response({ error: "unavailable" }, 503) : response({ rows: data });
}

export async function POST(request: Request) {
  const limit = rateLimit(`lists:${clientIp(request.headers)}`, LIMITS.personalLists);
  if (!limit.ok) return response({ error: "rate_limit" }, 429, { "Retry-After": String(limit.retryAfter) });
  // Read first: an import needs a fresher code than the other actions. A refusal is still answered only after sign-in.
  const read = await readChange(request);
  return ownerRoute(request, { path: "/api/lists", action: "input" in read ? read.input.action : undefined },
    async owner => "input" in read ? changeEntries(read.input, owner) : read.reply);
}

async function readChange(request: Request): Promise<{ input: z.infer<typeof bodyInput> } | { reply: Response }> {
  if (Number(request.headers.get("content-length")) > 600_000) return { reply: response({ error: "too_large" }, 413) };
  const text = await request.text();
  if (Buffer.byteLength(text) > 600_000) return { reply: response({ error: "too_large" }, 413) };
  let body: unknown;
  try { body = JSON.parse(text); }
  catch { return { reply: response({ error: "invalid_input" }, 400) }; }
  const parsed = bodyInput.safeParse(body);
  return parsed.success ? { input: parsed.data } : { reply: response({ error: "invalid_input" }, 400) };
}

async function changeEntries(input: z.infer<typeof bodyInput>, owner: string) {
  const db = storageClient();

  if ("csv" in input) {
    let result: Awaited<ReturnType<typeof parsePersonalCsv>>;
    try { result = await parsePersonalCsv(input.csv); }
    catch { return response({ error: "invalid_csv" }, 400); }
    if (input.action === "preview") return response(result);
    if (result.errors.length || !result.rows.length) return response({ error: "invalid_csv", ...result }, 422);
    const { data, error } = await db.rpc("import_wallet_personal_addresses", { p_owner: owner, p_rows: result.rows });
    if (error) return error.message === "Maximum 5000 active addresses"
      ? response({ error: "list_limit" }, 409) : response({ error: "unavailable" }, 503);
    return response({ imported: data, duplicates: result.duplicates });
  }

  const wallet = input.action === "add" ? await validateAddress(input.address) : undefined;
  if (wallet && !wallet.ok) return response({ error: "invalid_address" }, 400);
  const row = wallet?.ok && input.action === "add" ? { ...input.fields, address: wallet.address, chain: wallet.chain }
    : input.action === "edit" ? input.fields : null;
  const { data, error } = await db.rpc("mutate_wallet_personal_address", {
    p_owner: owner, p_action: input.action, p_entry: input.action === "add" ? null : input.id,
    p_updated_at: input.action === "add" ? null : input.updatedAt ?? null, p_row: row,
  }).single<{ outcome: string; entry_id: string | null }>();
  if (error || !data) return response({ error: "unavailable" }, 503);
  const { outcome, entry_id } = data;
  if (outcome === "saved") return response({ ok: true, id: entry_id });
  if (outcome === "not_found") return response({ error: outcome }, 404);
  if (outcome === "already_exists") return response({ error: outcome, id: entry_id }, 409);
  return response({ error: outcome }, 409);
}
