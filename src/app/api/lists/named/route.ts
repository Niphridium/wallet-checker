import { currentPersonalLabelFilter } from "@/lib/lists/model";
import { validateAddress } from "@/lib/chains/address";
import { z } from "zod";
import { ownerActionRoute, parseJsonText, privateJson } from "@/lib/api/owner-route";
import { requestOwner, storageClient } from "@/lib/storage/server";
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

/**
 * A write to a personal list goes through one SQL function that writes its 'list.change' journal row (C-41). A list that
 * a scheme reads, live or waiting for approval, needs the fresh code: the function answers so at the owner level, and the
 * write is repeated only after the session shows a code of the last 15 minutes. «Remove» and «delete» leave the rows with
 * an expiry mark.
 */
async function listWrite<T>(request: Request, write: (fresh: boolean) => Promise<T>, needsFresh: (result: T) => boolean): Promise<T | Response> {
  const first = await write(false);
  if (!needsFresh(first)) return first;
  const fresh = await requestOwner(request, "fresh");
  return "refusal" in fresh ? privateJson({ error: fresh.refusal }, 401) : write(true);
}

async function answer<T>(call: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await call;
  if (error) throw error;
  return data as T;
}

export async function POST(request: Request) {
  // An import needs a fresher code than the other actions; the wrapper reads the action only after sign-in (L-1).
  return ownerActionRoute(request, "/api/lists/named", 600_000, text => {
    const parsed = actions.safeParse(parseJsonText(text, 600_000));
    return parsed.success ? parsed.data : privateJson({ error: "invalid_input" }, 400);
  }, async (owner, input) => {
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
      const created = await answer<{ state: "saved"; id: string } | { state: "name_taken" }>(db.rpc("wallet_named_create",
        { p_owner: owner, p_name: input.name, p_category: input.category }));
      return created.state === "saved" ? privateJson({ id: created.id }) : privateJson({ error: "duplicate_name" }, 409);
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
      const marked = await listWrite(request, fresh => input.action === "remove"
        ? answer<string>(db.rpc("wallet_named_expire", { p_owner: owner, p_list: input.list, p_entry: input.id, p_fresh: fresh }))
        : answer<string>(db.rpc("wallet_named_archive", { p_owner: owner, p_list: input.list, p_fresh: fresh })), result => result === "fresh_required");
      if (marked instanceof Response) return marked;
      if (marked !== "saved") return privateJson({ error: "not_found" }, 404);
      return privateJson({ id: input.action === "remove" ? input.id : input.list });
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
    const added = await listWrite(request, fresh => answer<number>(db.rpc("wallet_named_insert", { p_owner: owner, p_list: input.list, p_rows: rows, p_fresh: fresh })),
      result => result === -2);
    if (added instanceof Response) return added;
    if (added < 0) return privateJson({ error: "not_found" }, 404);
    return privateJson({ added, duplicates: rows.length - added });
  });
}
