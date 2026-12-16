import "server-only";

/**
 * Every address the server calls (00-security.md, C-29). Constants only: an address never comes from the environment,
 * a user or a response. tests/outbound.cjs fails on `fetch(` anywhere else in server code.
 */
export const OUTBOUND = {
  trongrid: "https://api.trongrid.io",
  blockstream: "https://blockstream.info/api",
  ofacXml: "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.XML",
  ofacZip: "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN_XML.ZIP",
} as const;

/**
 * A request to one listed service; `path` is added to its address and may not lead to another host. `secret` headers
 * (an API key) go to that address only: such a request fails on a redirect, because fetch would carry its own headers
 * to whatever host a redirect names. Requests without a secret follow redirects as before.
 */
export function outboundFetch(service: keyof typeof OUTBOUND, path: string, init?: RequestInit, secret?: Record<string, string>): Promise<Response> {
  const url = new URL(OUTBOUND[service] + path);
  if (url.origin !== new URL(OUTBOUND[service]).origin) throw new Error("Outbound request left its service");
  if (!secret) return fetch(url.href, init);
  const headers = new Headers(init?.headers);
  for (const [name, value] of Object.entries(secret)) headers.set(name, value);
  return fetch(url.href, { ...init, headers, redirect: "error" });
}
