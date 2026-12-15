import { NextResponse } from "next/server";
import { renderToBuffer } from "@react-pdf/renderer";

import { ReportDocument } from "@/lib/pdf/ReportDocument";
import { requestOwner, storageClient } from "@/lib/storage/server";
import type { RiskReport } from "@/lib/risk/types";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const owner = await requestOwner(request);
  if (!owner) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const { id } = await params;
  if (!/^[a-f0-9-]{36}$/.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data, error } = await storageClient().from("wallet_reports").select("report,digest").eq("id", id).eq("owner_id", owner.id).single();
  if (error || !data) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const lang = new URL(request.url).searchParams.get("lang") === "ru" ? "ru" : "en";
  const bytes = await renderToBuffer(ReportDocument({ report: data.report as RiskReport, lang, meta: { reportHash: data.digest, onlineUrl: new URL(`/${lang}/account`,request.url).href, savedSnapshotId: id } }));
  return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="wallet-report-${id}.pdf"`, "Cache-Control": "private, no-store" } });
}
