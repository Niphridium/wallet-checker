import { validateAddress } from "@/lib/chains/address";
import { storageClient } from "@/lib/storage/server";
import { caseRequest, caseResponse, parseCaseReportSource, readCaseReportSnapshot } from "@/lib/cases/server";

export async function GET(request: Request) {
  return caseRequest(request, async owner => {
    const query = new URL(request.url).searchParams;
    if (query.has("historyAddress")) {
      const address = query.get("historyAddress") ?? "";
      const wallet = address.length <= 100 && await validateAddress(address);
      if (!wallet || !wallet.ok) return caseResponse({ error: "invalid_address" }, 400);
      const { data, error } = await storageClient().from("wallet_reports").select("id,report")
        .eq("owner_id", owner).eq("chain", wallet.chain).eq("address", wallet.address)
        .or("report->facts->>historyStatus.eq.checked,report->nativeTrxHistory->transfers->0.not.is.null,report->evidence->0.not.is.null")
        .order("generated_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
      if (error) throw error;
      return data ? caseResponse(data) : caseResponse({ error: "snapshot_missing" }, 404);
    }
    const source = parseCaseReportSource(query.get("checkId"), query.get("reportId"));
    if (!source) return caseResponse({ error: "invalid_case" }, 400);
    const snapshot = await readCaseReportSnapshot(owner, source);
    return snapshot ? caseResponse({ snapshot }) : caseResponse({ error: "snapshot_missing" }, 404);
  });
}
