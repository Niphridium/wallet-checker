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

/** A request to one listed service; `path` is added to its address and may not lead to another host. */
export function outboundFetch(service: keyof typeof OUTBOUND, path: string, init?: RequestInit): Promise<Response> {
  const url = new URL(OUTBOUND[service] + path);
  if (url.origin !== new URL(OUTBOUND[service]).origin) throw new Error("Outbound request left its service");
  return fetch(url.href, init);
}
