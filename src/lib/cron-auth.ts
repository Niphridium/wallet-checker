import "server-only";
import { timingSafeEqual } from "node:crypto";

/** A shorter secret could be guessed; scripts/deploy-storage-env.mjs creates 64 characters. */
const MIN_SECRET_LENGTH = 32;

/**
 * Vercel Cron sends `Authorization: Bearer <CRON_SECRET>`. Returns the 401 reply for anyone else, null for the scheduler.
 * Without CRON_SECRET in the environment, or with one shorter than 32 characters, every request is refused.
 */
export function rejectUnlessCron(request: Request): Response | null {
  const secret = process.env.CRON_SECRET ?? "";
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  if (secret.length >= MIN_SECRET_LENGTH && supplied.length === expected.length && timingSafeEqual(supplied, expected)) return null;
  return Response.json({ error: "Unauthorized" }, { status: 401 });
}
