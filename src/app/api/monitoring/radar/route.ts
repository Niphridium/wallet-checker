import { CHAINS } from "@/lib/chains/chain";
import { ownerRoute, privateJson } from "@/lib/api/owner-route";
import { storageClient } from "@/lib/storage/server";
import type { MonitoredWallet } from "@/lib/monitor/model";
import type { RadarPoint, RadarWallet } from "@/lib/monitor/radar";

export async function GET(request: Request) {
  return ownerRoute(request, "/api/monitoring/radar", async owner => {
    const db = storageClient();
    const { data, error } = await db.rpc("list_monitored_wallets", { p_owner: owner });
    if (error) throw error;
    const wallets: RadarWallet[] = (data as MonitoredWallet[]).map(({id,chain,address,label,active,report_id,level}) =>
      ({id,chain,address,label,active,report_id,level,monitored:true,history:[]}));
    const byAddress = new Map(wallets.map(wallet => [wallet.chain + ":" + wallet.address, wallet]));
    const fields = "id,chain,address,generated_at,level:report->>level,score:report->score,method:report->>methodologyVersion,coverage:report->>coverage,verdict:report->>verdict,complete:report->complete";
    const size = 250;
    for (let offset = 0; ; offset += size) {
      const result = await db.from("wallet_reports").select(fields).eq("owner_id", owner)
        .in("chain", CHAINS).order("generated_at", { ascending: false }).order("id").range(offset, offset + size - 1);
      if (result.error) throw result.error;
      for (const row of result.data) {
        const key = row.chain + ":" + row.address;
        let wallet = byAddress.get(key);
        if (!wallet) {
          wallet = { id: key, chain: row.chain, address: row.address, active: false, label: null,
            report_id: row.id, monitored: false, level: null, history: [] };
          byAddress.set(key, wallet);
          wallets.push(wallet);
        }
        if (!wallet.history.length) wallet.report_id = row.id;
        if (row.id === wallet.report_id && (row.level === "high" || row.level === "medium" || row.level === "low")) wallet.level = row.level;
        const point: RadarPoint = { id: row.id, generated_at: row.generated_at, score: typeof row.score === "number" ? row.score : null,
          method: typeof row.method === "string" ? row.method : null, coverage: row.coverage ?? (row.method ? "full_wallet_check" : null),
          verdict: typeof row.verdict === "string" ? row.verdict : null, complete: row.complete === true };
        wallet.history.push(point);
      }
      if (result.data.length < size) break;
    }
    return privateJson({wallets});
  });
}
