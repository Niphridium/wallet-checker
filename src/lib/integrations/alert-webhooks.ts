import "server-only";
import { createHmac } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

const nonPublicIPv4 = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) {
  nonPublicIPv4.addSubnet(network, prefix);
}

export function webhookMaster() {
  const value = process.env.WALLET_ALERT_WEBHOOK_KEY ?? "";
  return /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, "hex") : null;
}

// The operator assigns an exact receiver to each owner. The browser never supplies a URL.
export function allowedWebhook(owner: string): URL | null {
  try {
    const config = JSON.parse(process.env.WALLET_ALERT_WEBHOOK_TARGETS ?? "{}") as Record<string, unknown>;
    const raw = Object.hasOwn(config, owner) ? config[owner] : undefined;
    if (typeof raw !== "string" || raw.length > 512) return null;
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash
        || isIP(url.hostname) || !url.hostname.includes(".")) return null;
    return url;
  } catch {
    return null;
  }
}

export function alertSigningSecret(master: Buffer, owner: string, generation: string): string {
  return createHmac("sha256", master).update(`wallet-alert-v1:${owner}:${generation}`).digest("hex");
}

export type AlertDelivery = {
  event_id: string;
  owner_id: string;
  generation: string;
  chain: "tron" | "bitcoin";
  event_at: string;
  attempts: number;
  lease_id: string;
  endpoint: string;
};

export function alertEvent(delivery: Pick<AlertDelivery, "event_id" | "chain" | "event_at">) {
  return {
    version: 1,
    type: "monitor.alert.created",
    id: delivery.event_id,
    chain: delivery.chain,
    occurredAt: new Date(delivery.event_at).toISOString(),
  };
}

export function signedAlert(delivery: AlertDelivery, secret: string, timestamp: number) {
  const body = JSON.stringify(alertEvent(delivery));
  const signature = createHmac("sha256", Buffer.from(secret, "hex")).update(`${timestamp}.${body}`).digest("hex");
  return {
    body,
    headers: {
      "Content-Type": "application/json",
      "Content-Length": String(Buffer.byteLength(body)),
      "X-Wallet-Event-Id": delivery.event_id,
      "X-Wallet-Timestamp": String(timestamp),
      "X-Wallet-Signature": `v1=${signature}`,
    },
  };
}

export async function postAlert(target: URL, message: ReturnType<typeof signedAlert>): Promise<number> {
  // Resolve before opening the TLS connection and connect to the checked address directly.
  const resolver = new Resolver({ timeout: 1500, tries: 1 });
  const addresses = await resolver.resolve4(target.hostname);
  if (!addresses.length || addresses.some(address => isIP(address) !== 4 || nonPublicIPv4.check(address))) {
    throw new Error("Webhook requires public IPv4 DNS records");
  }
  return new Promise((resolve, reject) => {
    const send = request({
      hostname: addresses[0],
      servername: target.hostname,
      rejectUnauthorized: true,
      port: 443,
      method: "POST",
      path: target.pathname,
      agent: false,
      headers: { ...message.headers, Host: target.host },
      signal: AbortSignal.timeout(5000),
    }, response => {
      const status = response.statusCode ?? 0;
      response.destroy();
      resolve(status);
    });
    send.once("error", reject);
    send.end(message.body);
  });
}

export function alertDeliveryStatus(attempts: number, status: number | null) {
  if (status !== null && status >= 200 && status < 300) return "delivered";
  const retry = status === null || status === 408 || status === 425 || status === 429 || status >= 500;
  return retry && attempts < 3 ? "pending" : "failed";
}
