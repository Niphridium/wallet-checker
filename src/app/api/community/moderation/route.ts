import { NextResponse } from "next/server";
import { isModerator, moderate, moderateSchema, moderationQueue } from "@/lib/community/server";
import { requestOwner, storageConfigured } from "@/lib/storage/server";

async function actor(request: Request) {
  const user = await requestOwner(request);
  if (!user) return null;
  const role = await isModerator(user.id);
  return role ? { id: user.id, role } : null;
}

export async function GET(request: Request) {
  if (!storageConfigured()) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const who = await actor(request);
  if (!who) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  try {
    return NextResponse.json({ role: who.role, queue: await moderationQueue() }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Storage read failed" }, { status: 503 });
  }
}

export async function POST(request: Request) {
  if (!storageConfigured()) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const who = await actor(request);
  if (!who) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const parsed = moderateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 422 });
  const result = await moderate(who, parsed.data);
  return NextResponse.json(result, { status: result.ok ? 200 : result.error === "not_found" ? 404 : 409 });
}
