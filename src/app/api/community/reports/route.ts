import { NextResponse } from "next/server";
import { communitySignal, submitReport, submitSchema } from "@/lib/community/server";
import { validateTronAddress } from "@/lib/chains/tron";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { requestOwner, storageConfigured } from "@/lib/storage/server";

/** Публичный сигнал сообщества по адресу: только проверенные модератором сообщения. */
export async function GET(request: Request) {
  if (!storageConfigured()) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  if (!rateLimit(`community-read:${clientIp(request.headers)}`, 30).ok) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  const address = new URL(request.url).searchParams.get("address") ?? "";
  const check = await validateTronAddress(address);
  if (!check.ok) return NextResponse.json({ error: "Invalid address" }, { status: 400 });
  const signal = await communitySignal(check.address);
  if (!signal) return NextResponse.json({ error: "Storage read failed" }, { status: 503 });
  return NextResponse.json(signal, { headers: { "Cache-Control": "public, max-age=60" } });
}

/** Новое сообщение. Публикуется только после модерации. */
export async function POST(request: Request) {
  if (!storageConfigured()) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  if (!rateLimit(`community-submit:${clientIp(request.headers)}`, 5).ok) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  const user = await requestOwner(request);
  if (!user) return NextResponse.json({ error: "sign_in" }, { status: 401 });
  if (!user.email_confirmed_at) return NextResponse.json({ error: "email_unconfirmed" }, { status: 403 });

  const text = await request.text();
  if (text.length > 30_000) return NextResponse.json({ error: "too_large" }, { status: 413 });
  let json: unknown;
  try { json = JSON.parse(text); } catch { return NextResponse.json({ error: "bad_json" }, { status: 400 }); }
  const parsed = submitSchema.safeParse(json);
  if (!parsed.success) return NextResponse.json({ error: "invalid", fields: parsed.error.issues.map((i) => i.path.join(".")) }, { status: 422 });
  const addr = await validateTronAddress(parsed.data.address);
  if (!addr.ok) return NextResponse.json({ error: "invalid", fields: ["address"] }, { status: 422 });

  const result = await submitReport(user, { ...parsed.data, address: addr.address });
  if (!result.ok) {
    const status = { too_young: 403, limit: 429, duplicate: 409, pii: 422, storage: 503 }[result.code];
    return NextResponse.json({ error: result.code, existing: result.existing }, { status });
  }
  return NextResponse.json(result, { status: 201 });
}
