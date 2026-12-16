import { currentPersonalLabelFilter } from "@/lib/lists/model";
import { validateAddress } from "@/lib/chains/address";
import { z } from "zod";
import { ownerRoute, privateJson } from "@/lib/api/owner-route";
import { storageClient } from "@/lib/storage/server";
import { namedCategories, namedWalletEntry } from "@/lib/lists/named";
import { namedInput, normalizeEntry, parseNamedCsv } from "@/lib/lists/named-input";

const actions = z.discriminatedUnion("action", [
  z.object({ action: z.literal("summary") }),
  z.object({ action: z.literal("walletEntry"), list: z.uuid(), address: z.string().trim().max(100), record: z.uuid().optional() }),
  z.object({ action: z.literal("walletLists"), address: z.string().trim().max(100) }),
  z.object({ action: z.literal("walletStatus"), address: z.string().trim().max(100) }),
  z.object({ action: z.literal("create"), name: z.string().trim().min(1).max(80), category: z.enum(namedCategories) }),
  z.object({ action: z.literal("search"), list: z.uuid(),
    query: z.string().trim().max(254).default(""), page: z.int().min(0).max(100000).default(0) }),
  z.object({ action: z.literal("add"), list: z.uuid(), entry: namedInput }),
  z.object({ action: z.enum(["preview", "import"]), list: z.uuid(), csv: z.string().max(500000) }),
  z.object({ action: z.literal("remove"), list: z.uuid(), id: z.uuid() }),
  z.object({ action: z.literal("delete"), list: z.uuid() }),
]);

async function readAction(request: Request): Promise<{ input: z.infer<typeof actions> } | { reply: Response }> {
  if (Number(request.headers.get("content-length")) > 600000) return { reply: privateJson({ error: "too_large" }, 413) };
  const text = await request.text();
  if (Buffer.byteLength(text) > 600000) return { reply: privateJson({ error: "too_large" }, 413) };
  let body: unknown;
  try { body = JSON.parse(text); }
  catch { return { reply: privateJson({ error: "invalid_input" }, 400) }; }
  const parsed = actions.safeParse(body);
  return parsed.success ? { input: parsed.data } : { reply: privateJson({ error: "invalid_input" }, 400) };
}

export async function POST(request: Request) {
  // Read first: an import needs a fresher code than the other actions. A refusal is still answered only after sign-in.
  const read = await readAction(request);
  return ownerRoute(request, { path: "/api/lists/named", action: "input" in read ? read.input.action : undefined }, async owner => {
    if (!("input" in read)) return read.reply;
    const { input } = read;
    const db = storageClient();
    if (input.action === "walletLists" || input.action === "walletStatus" || input.action === "walletEntry") {
      const wallet = await validateAddress(input.address);
      if (!wallet.ok) return privateJson({ error: "invalid_address" }, 400);
      if (input.action === "walletEntry") {
        let query = db.from("wallet_named_entries").select("id,kind,value,chain,reason,valid_until,created_at")
          .eq("owner_id", owner).eq("list_id", input.list).eq("kind", "wallet_address")
          .eq("chain", wallet.chain).eq("value", wallet.address);
        if (input.record) query = query.eq("id", input.record);
        const { data, error } = await query.maybeSingle();
        if (error) throw error;
        const entry = namedWalletEntry(data);
        return privateJson({ rows: entry ? [entry] : [], total: entry ? 1 : 0 });
      }
      if (input.action === "walletStatus") {
        const [personal, named] = await Promise.all([
          db.from("wallet_personal_addresses").select("id,category,label,reason,source,valid_until")
            .eq("owner_id", owner).eq("chain", wallet.chain).eq("address", wallet.address)
            .eq("active", true).or(currentPersonalLabelFilter()),
          db.rpc("wallet_named_matches", { p_owner: owner, p_chain: wallet.chain, p_addresses: [wallet.address] }),
        ]);
        if (personal.error || named.error) throw new Error("Wallet status unavailable");
        return privateJson({ matches: [...personal.data, ...named.data] });
      }
      const [personal, lists, memberships] = await Promise.all([
        db.from("wallet_personal_addresses").select("id,category,label,valid_until")
          .eq("owner_id", owner).eq("active", true).eq("chain", wallet.chain).eq("address", wallet.address).maybeSingle(),
        db.rpc("wallet_named_list_summary", { p_owner: owner }),
        db.from("wallet_named_entries").select("id,list_id,reason,valid_until,created_at").eq("owner_id", owner)
          .eq("kind", "wallet_address").eq("chain", wallet.chain).eq("value", wallet.address),
      ]);
      if (personal.error || lists.error || memberships.error) throw new Error("Wallet lists unavailable");
      return privateJson({ personal: personal.data, lists: lists.data, memberships: memberships.data });
    }
    if (input.action === "summary") {
      const { data, error } = await db.rpc("wallet_named_list_summary", { p_owner: owner });
      if (error) throw error;
      return privateJson({ lists: data });
    }
    if (input.action === "create") {
      const { data, error } = await db.from("wallet_named_lists")
        .insert({ owner_id: owner, name: input.name, category: input.category }).select("id").single();
      if (error?.code === "23505") return privateJson({ error: "duplicate_name" }, 409);
      if (error) throw error;
      return privateJson(data);
    }
    if (input.action === "search") {
      // Only wallet addresses: the kind filter keeps out rows of removed kinds that are still stored.
      const { data, error } = await db.rpc("wallet_named_search_v2", {
        p_owner: owner, p_list: input.list, p_kind: "wallet_address", p_search: input.query || null, p_hash: null, p_offset: input.page * 20,
      });
      if (error) throw error;
      const rows: { total?: number }[] = data ?? [];
      return privateJson({ rows: rows.flatMap(row => namedWalletEntry(row) ?? []), total: Number(rows[0]?.total ?? 0) });
    }
    if (input.action === "remove" || input.action === "delete") {
      const deletion = input.action === "remove"
        ? db.from("wallet_named_entries").delete().eq("list_id", input.list).eq("id", input.id)
        : db.from("wallet_named_lists").delete().eq("id", input.list);
      const { data, error } = await deletion.eq("owner_id", owner).select("id").maybeSingle();
      if (error) throw error;
      return data ? privateJson(data) : privateJson({ error: "not_found" }, 404);
    }
    let rows;
    if (input.action === "add") {
      const row = await normalizeEntry(input.entry);
      if (!row) return privateJson({ error: "invalid_input" }, 400);
      rows = [row];
    } else {
      const csv = await parseNamedCsv(input.csv).catch(() => null);
      if (!csv) return privateJson({ error: "invalid_csv" }, 400);
      if (input.action === "preview") return privateJson({ ready: csv.rows.length, invalid: csv.invalid });
      if (csv.invalid.length) return privateJson({ error: "invalid_csv" }, 422);
      rows = csv.rows;
    }
    const { data, error } = await db.rpc("wallet_named_insert", { p_owner: owner, p_list: input.list, p_rows: rows });
    if (error) throw error;
    if (data === -1) return privateJson({ error: "not_found" }, 404);
    return privateJson({ added: data, duplicates: rows.length - data });
  });
}
