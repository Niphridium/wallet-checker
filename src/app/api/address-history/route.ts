import { walletKey } from "@/core/signals/model";
import { LEGACY_PAGE } from "@/core/tasks/legacy";
import { legacyAlerts } from "@/core/tasks/server";
import { ownerRoute, privateJson } from "@/lib/api/owner-route";
import { validateAddress } from "@/lib/chains/address";
import { storageClient } from "@/lib/storage/server";

const PAGE_SIZE = 30;

export async function GET(request: Request) {
  return ownerRoute(request, "/api/address-history", async owner => {
    const params = new URL(request.url).searchParams;
    const raw = params.get("address") ?? "";
    const page = Number(params.get("page") ?? 0);
    if (raw.length > 100 || !Number.isSafeInteger(page) || page < 0 || page > 1000) {
      return privateJson({ error: "invalid_address" }, 400);
    }
    const wallet = await validateAddress(raw);
    if (!wallet.ok) return privateJson({ error: "invalid_address" }, 400);

    if (params.get("source") === "legacy") {
      // Radar signals from before the move that became no signal (ADR-047): they stay in the address history, read-only.
      const alerts = await legacyAlerts(owner, { wallet: walletKey(wallet.chain, wallet.address), page });
      return privateJson({ alerts: alerts.slice(0, LEGACY_PAGE), more: alerts.length > LEGACY_PAGE });
    }

    if (params.get("source") === "transactions") {
      // A wallet can be on both sides. Match the actual transfer fields, never screening metadata.
      const address = wallet.address;
      const btc = wallet.chain === "bitcoin";
      const db = storageClient();
      const read = (transaction: object) => db.from("wallet_transaction_analyses")
        .select("id,tx_id,observed_at").eq("owner_id", owner).eq("chain", wallet.chain)
        .contains("result", { transaction }).order("observed_at", { ascending: false }).order("id")
        .range(0, (page + 1) * PAGE_SIZE);
      const [send, receive] = await Promise.all([
        read(btc ? { inputs: [{ kind: "previous_output", address }] } : { transfers: [{ from: address }] }),
        read(btc ? { outputs: [{ address }] } : { transfers: [{ to: address }] }),
      ]);
      if (send.error || receive.error) throw new Error("Transaction history unavailable");
      const matches = new Map<string, { id: string; hash: string; at: string; roles: string[] }>();
      for (const [rows, role] of [[send.data, btc ? "input" : "sender"], [receive.data, btc ? "output" : "recipient"]] as const) {
        for (const row of rows) {
          const item = matches.get(row.id) ?? { id: row.id, hash: row.tx_id, at: row.observed_at, roles: [] as string[] };
          item.roles.push(role);
          matches.set(row.id, item);
        }
      }
      const sorted = [...matches.values()].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
      return privateJson({ transactions: sorted.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE), more: sorted.length > (page + 1) * PAGE_SIZE });
    }

    const { data, error } = await storageClient().from("wallet_address_mentions")
      .select("source_type,source_id,version,role,tx_id,seen_at,annotation_ids")
      .eq("owner_id", owner).eq("chain", wallet.chain).eq("address", wallet.address)
      // Rows of old alerts ('alert') stay until 20261217070200; this release shows those alerts from the journal
      // (source=legacy), so the list of places takes only the sources the page opens (AddressHistory.tsx, `sources`).
      .in("source_type", ["report", "case", "personal_list"])
      .order("seen_at", { ascending: false }).order("source_type").order("source_id").order("version", { ascending: false })
      .order("role").order("tx_id").range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    if (error) throw error;
    return privateJson({ address: wallet.address, chain: wallet.chain, mentions: data.slice(0, PAGE_SIZE), more: data.length > PAGE_SIZE });
  });
}
