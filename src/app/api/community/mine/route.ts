import { NextResponse } from "next/server";
import { isModerator, myReports } from "@/lib/community/server";
import { requestOwner, storageConfigured } from "@/lib/storage/server";

export async function GET(request: Request) {
  if (!storageConfigured()) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const user = await requestOwner(request);
  if (!user) return NextResponse.json({ error: "sign_in" }, { status: 401 });
  const [reports, role] = await Promise.all([myReports(user.id), isModerator(user.id)]);
  return NextResponse.json({ reports, role }, { headers: { "Cache-Control": "private, no-store" } });
}
