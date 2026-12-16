import { ownerRoute } from "@/lib/api/owner-route";
import { importMarket, readMarket } from "@/programs/market/server";

/**
 * «Рынок» (03-market.md «Маршруты»): GET the uploads, one upload and one line at the owner level; POST the import of a file
 * with a fresh code. The body is the file itself (NDJSON), read only after the sign-in check (src/programs/market/server.ts).
 */
export async function GET(request: Request) {
  return ownerRoute(request, "/api/market", owner => readMarket(request, owner));
}

export async function POST(request: Request) {
  return ownerRoute(request, "/api/market", owner => importMarket(request, owner));
}
