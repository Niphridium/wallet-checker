/**
 * Requests that another site starts in its visitors' browsers: a form post, a fetch, an image, a frame.
 * Each visitor has an own IP, so the per-IP limits do not stop them. Browsers mark such requests with
 * Sec-Fetch-Site. Browsers without it (Safari before 16.4) are judged by the host in Origin, else in Referer;
 * requests with none of the three (scripts) are not refused.
 */
export function fromOtherSite(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  if (site !== null) return site !== "same-origin" && site !== "none";
  const source = headers.get("origin") ?? headers.get("referer");
  if (source === null) return false;
  // "null" (an opaque origin) and other unreadable values count as another site.
  return URL.parse(source)?.host !== headers.get("host");
}

/** For guest routes that spend provider credits or store rows: the 403 reply for another site, null otherwise. */
export function refuseOtherSite(request: Request): Response | null {
  return fromOtherSite(request.headers)
    ? Response.json({ error: "cross_site" }, { status: 403, headers: { "Cache-Control": "private, no-store" } })
    : null;
}

/**
 * Whether the address link /report/<address> may build a report: for our own pages, and for a person who opens
 * the link from another site as a page. Prefetches and other sites' images, frames and fetches build nothing.
 */
export function mayBuildFromLink(headers: Headers): boolean {
  if (/prefetch|prerender/i.test(headers.get("sec-purpose") ?? headers.get("purpose") ?? "")) return false;
  return !fromOtherSite(headers) || (headers.get("sec-fetch-mode") === "navigate" && headers.get("sec-fetch-dest") === "document");
}
