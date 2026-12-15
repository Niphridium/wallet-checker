import { currentPersonalLabelFilter } from "@/lib/lists/model";
import { validateAddress } from "@/lib/chains/address";
import { findDemoApplication } from "@/lib/onboarding/demo-review";
import { z } from "zod";
import { caseRequest, caseResponse } from "@/lib/cases/server";
import { storageClient } from "@/lib/storage/server";
import { applicationKinds, entryKinds, namedCategories } from "@/lib/lists/named";
import { documentHash, namedInput, normalizeEntry, parseNamedCsv } from "@/lib/lists/named-input";

const actions = z.discriminatedUnion("action", [
  z.object({ action: z.literal("summary") }),
  z.object({ action: z.literal("walletEntry"), list: z.uuid(), address: z.string().trim().max(100), record: z.uuid().optional() }),
  z.object({ action: z.literal("walletLists"), address: z.string().trim().max(100) }),
  z.object({ action: z.literal("walletStatus"), address: z.string().trim().max(100) }),
  z.object({ action: z.literal("screen"), application: z.string().max(80) }),
  z.object({
    action: z.literal("blockApplication"), application: z.string().max(80),
    target: z.union([z.object({ list: z.uuid() }).strict(), z.object({ name: z.string().trim().min(1).max(80) }).strict()]),
    kinds: z.array(z.enum(applicationKinds)).min(1).max(applicationKinds.length).refine(items => new Set(items).size === items.length),
    reason: z.string().trim().max(500), valid_until: z.iso.date().nullable().default(null),
  }).strict(),
  z.object({ action: z.literal("create"), name: z.string().trim().min(1).max(80), category: z.enum(namedCategories) }),
  z.object({ action: z.literal("search"), list: z.uuid(), kind: z.enum(entryKinds).optional(),
    query: z.string().trim().max(254).default(""), page: z.int().min(0).max(100000).default(0) }),
  z.object({ action: z.literal("add"), list: z.uuid(), entry: namedInput }),
  z.object({ action: z.enum(["preview", "import"]), list: z.uuid(), csv: z.string().max(500000) }),
  z.object({ action: z.literal("remove"), list: z.uuid(), id: z.uuid() }),
  z.object({ action: z.literal("delete"), list: z.uuid() }),
]);

export async function POST(request: Request) {
  return caseRequest(request, async owner => {
    const text = await request.text();
    if (Buffer.byteLength(text) > 600000) return caseResponse({ error: "too_large" }, 413);
    let body: unknown;
    try { body = JSON.parse(text); }
    catch { return caseResponse({ error: "invalid_input" }, 400); }
    const parsed = actions.safeParse(body);
    if (!parsed.success) return caseResponse({ error: "invalid_input" }, 400);
    const input = parsed.data;
    const db = storageClient();
    if (input.action === "screen" || input.action === "blockApplication") {
      const application = findDemoApplication(input.application, "kyc");
      if (!application) return caseResponse({ error: "invalid_input" }, 400);
      const suffix = application.id.slice(-3);
      const values = {
        application: application.id, email: `demo${suffix}@example.com`, phone: `+12025550${suffix}`,
        ip: `203.0.113.${suffix}`, country: "KZ", document_number: documentHash(owner, "DEMO-ID-" + suffix),
      };
      const target = input.action === "blockApplication" ? input.target : undefined;
      const rows = input.action === "blockApplication" ? input.kinds.map(kind => ({
        kind, value: values[kind], reason: input.reason, valid_until: input.valid_until,
      })) : null;
      const { data, error } = await db.rpc("wallet_demo_screen", {
        p_owner: owner, p_values: values, p_rows: rows,
        p_list: target && "list" in target ? target.list : null,
        p_name: target && "name" in target ? target.name : null,
      });
      if (error?.code === "23505") return caseResponse({ error: "duplicate_name" }, 409);
      if (error) throw error;
      if (!data) return caseResponse({ error: "not_found" }, 404);
      const sample = { application: values.application, email: values.email, phone: values.phone, ip: values.ip, country: values.country };
      return caseResponse({ ...data, sample: [values.email, values.phone, values.ip, values.country], fields: sample });
    }
    if (input.action === "walletLists" || input.action === "walletStatus" || input.action === "walletEntry") {
      const wallet = await validateAddress(input.address);
      if (!wallet.ok) return caseResponse({ error: "invalid_address" }, 400);
      if (input.action === "walletEntry") {
        let query = db.from("wallet_named_entries").select("id,kind,value,chain,reason,valid_until,created_at")
          .eq("owner_id", owner).eq("list_id", input.list).eq("kind", "wallet_address")
          .eq("chain", wallet.chain).eq("value", wallet.address);
        if (input.record) query = query.eq("id", input.record);
        const { data, error } = await query.maybeSingle();
        if (error) throw error;
        return caseResponse({ rows: data ? [{ ...data, applications: [] }] : [], total: data ? 1 : 0 });
      }
      if (input.action === "walletStatus") {
        const [personal, named] = await Promise.all([
          db.from("wallet_personal_addresses").select("id,category,label,reason,source,valid_until")
            .eq("owner_id", owner).eq("chain", wallet.chain).eq("address", wallet.address)
            .eq("active", true).or(currentPersonalLabelFilter()),
          db.rpc("wallet_named_matches", { p_owner: owner, p_chain: wallet.chain, p_addresses: [wallet.address] }),
        ]);
        if (personal.error || named.error) throw new Error("Wallet status unavailable");
        return caseResponse({ matches: [...personal.data, ...named.data] });
      }
      const [personal, lists, memberships] = await Promise.all([
        db.from("wallet_personal_addresses").select("id,category,label,valid_until")
          .eq("owner_id", owner).eq("active", true).eq("chain", wallet.chain).eq("address", wallet.address).maybeSingle(),
        db.rpc("wallet_named_list_summary", { p_owner: owner }),
        db.from("wallet_named_entries").select("id,list_id,reason,valid_until,created_at").eq("owner_id", owner)
          .eq("kind", "wallet_address").eq("chain", wallet.chain).eq("value", wallet.address),
      ]);
      if (personal.error || lists.error || memberships.error) throw new Error("Wallet lists unavailable");
      return caseResponse({ personal: personal.data, lists: lists.data, memberships: memberships.data });
    }
    if (input.action === "summary") {
      const { data, error } = await db.rpc("wallet_named_list_summary", { p_owner: owner });
      if (error) throw error;
      return caseResponse({ lists: data });
    }
    if (input.action === "create") {
      const { data, error } = await db.from("wallet_named_lists")
        .insert({ owner_id: owner, name: input.name, category: input.category }).select("id").single();
      if (error?.code === "23505") return caseResponse({ error: "duplicate_name" }, 409);
      if (error) throw error;
      return caseResponse(data);
    }
    if (input.action === "search") {
      const { data, error } = await db.rpc("wallet_named_search_v2", {
        p_owner: owner, p_list: input.list, p_kind: input.kind ?? null,
        p_search: input.kind === "document_number" ? null : input.query || null,
        p_hash: input.query ? documentHash(owner, input.query) : null, p_offset: input.page * 20,
      });
      if (error) throw error;
      return caseResponse({ rows: data, total: Number(data[0]?.total ?? 0) });
    }
    if (input.action === "remove" || input.action === "delete") {
      const deletion = input.action === "remove"
        ? db.from("wallet_named_entries").delete().eq("list_id", input.list).eq("id", input.id)
        : db.from("wallet_named_lists").delete().eq("id", input.list);
      const { data, error } = await deletion.eq("owner_id", owner).select("id").maybeSingle();
      if (error) throw error;
      return data ? caseResponse(data) : caseResponse({ error: "not_found" }, 404);
    }
    let rows;
    if (input.action === "add") {
      const row = await normalizeEntry(owner, input.entry);
      if (!row) return caseResponse({ error: "invalid_input" }, 400);
      rows = [row];
    } else {
      const csv = await parseNamedCsv(owner, input.csv).catch(() => null);
      if (!csv) return caseResponse({ error: "invalid_csv" }, 400);
      if (input.action === "preview") return caseResponse({ ready: csv.rows.length, invalid: csv.invalid });
      if (csv.invalid.length) return caseResponse({ error: "invalid_csv" }, 422);
      rows = csv.rows;
    }
    const { data, error } = await db.rpc("wallet_named_insert", { p_owner: owner, p_list: input.list, p_rows: rows });
    if (error) throw error;
    if (data === -1) return caseResponse({ error: "not_found" }, 404);
    return caseResponse({ added: data, duplicates: rows.length - data });
  });
}
