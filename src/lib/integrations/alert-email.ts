import { digestText } from "../monitor/digest-text";
import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";

export function emailConfig() {
  const key = process.env.WALLET_RESEND_KEY;
  const from = process.env.WALLET_ALERT_FROM;
  if (process.env.WALLET_ALERT_EMAIL_ENABLED !== "true" || !key || !from || !z.email().safeParse(from).success) return null;
  return { key, from };
}

export function confirmedRecipient(user?: { email?: string; email_confirmed_at?: string } | null) {
  if (!user?.email_confirmed_at || !user.email || !z.email().safeParse(user.email).success) return null;
  return { email: user.email, hash: createHash("sha256").update(user.email).digest("hex") };
}

export async function sendDigest(config: NonNullable<ReturnType<typeof emailConfig>>, recipient: string,
  generation: string, day: string, ru: boolean, count: number) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(6000),
    headers: { Authorization: "Bearer " + config.key, "Content-Type": "application/json",
      "Idempotency-Key": "wallet-alert/" + generation + "/" + day },
    body: JSON.stringify({ from: config.from, to: [recipient], ...digestText(ru, count) }),
  });
  return response.ok && z.object({ id: z.uuid() }).safeParse(await response.json()).success;
}
