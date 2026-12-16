import { ownerRoute, privateJson } from "@/lib/api/owner-route";
import { storageClient } from "@/lib/storage/server";

export async function GET(request: Request) {
  return ownerRoute(request, "/api/graphs/overview", async owner => {
    const db = storageClient();
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const [library, recent] = await Promise.all([
      db.from("wallet_cases").select("id,title,current_version,updated_at", { count: "exact" })
        .eq("owner_id", owner).eq("archived", false).order("updated_at", { ascending: false }).order("id").limit(1),
      db.from("wallet_cases").select("id", { head: true, count: "exact" })
        .eq("owner_id", owner).eq("archived", false).gte("updated_at", since),
    ]);
    if (library.error) throw library.error;
    if (recent.error) throw recent.error;
    if (library.count == null || recent.count == null) throw new Error("Graph count unavailable");
    return privateJson({ total: library.count, recent: recent.count, latest: library.data[0] ?? null });
  });
}
