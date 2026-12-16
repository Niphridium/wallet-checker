import type { SourceErrorReason, SourceStatus } from "./types";

/** Status code in the messages the provider clients throw: "TronGrid 429 /path", "OpenSanctions 402", "Bitcoin API HTTP 503". */
const HTTP_STATUS = /\b(?:TronGrid|OpenSanctions|HTTP) (\d{3})\b/;

/** Socket-level codes in error.cause.code: the connection failed or dropped, also while the body was read. */
const NETWORK_CODE = /^(?:UND_ERR_SOCKET|UND_ERR_CLOSED|ECONNRESET|ECONNREFUSED|ECONNABORTED|EPIPE|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ENETDOWN)$/;

/** Failures that a retry within a minute can fix. */
const TRANSIENT: ReadonlySet<SourceErrorReason> = new Set(["timeout", "network", "rate_limited", "upstream_error"]);

/** Maps a failed source request to a reason the report can explain. */
export function sourceErrorReason(error: unknown): SourceErrorReason {
  if (!(error instanceof Error)) return "unknown";
  if (error.name === "TimeoutError" || error.name === "AbortError") return "timeout";
  // fetch names the socket-level cause in cause.code, e.g. UND_ERR_CONNECT_TIMEOUT or ECONNRESET.
  const code = String((error.cause as { code?: unknown } | undefined)?.code ?? "");
  if (/TIMEOUT|TIMEDOUT/.test(code)) return "timeout";
  if (NETWORK_CODE.test(code) || error.message === "fetch failed") return "network";
  const status = HTTP_STATUS.exec(error.message)?.[1];
  if (status) return httpReason(Number(status));
  if (error instanceof SyntaxError || error.name === "ZodError" || /\binvalid\b/i.test(error.message)) return "invalid_response";
  return "unknown";
}

function httpReason(status: number): SourceErrorReason {
  if (status === 429) return "rate_limited";
  if (status === 402) return "quota_exhausted";
  if (status === 401 || status === 403) return "auth_or_blocked";
  return status >= 500 ? "upstream_error" : "unknown";
}

/**
 * OpenSanctions is optional. A used-up quota or a refused key lasts longer than one report,
 * so the source is recorded as not checked and the report stays complete without it.
 * Other failures stay errors and leave the report incomplete.
 */
export function screeningFailure(reason: SourceErrorReason): SourceStatus {
  const lasting = reason === "quota_exhausted" || reason === "auth_or_blocked";
  return { id: "opensanctions", status: lasting ? "unavailable" : "error", note: { kind: "error", reason } };
}

/** True when a retry within a minute may fix a failure for this reason. */
export function isTransient(reason: SourceErrorReason | undefined): boolean {
  return !!reason && TRANSIENT.has(reason);
}

/** True when a source, or one of its failed on-chain parts, failed for a reason that a retry within a minute may fix. */
export function transientFailure(sources: SourceStatus[]): boolean {
  return sources.some(({ status, note }) => status === "error" && (
    ("reason" in note && isTransient(note.reason)) || (note.kind === "error" && !!note.parts?.some(part => isTransient(part.reason)))));
}
