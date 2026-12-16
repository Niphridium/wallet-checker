/**
 * The one cleaner of untrusted text on input (C-15 of 00-security.md): names typed by a person or read from an imported file.
 * Control characters and direction marks go, whitespace collapses to single spaces, and the length is cut to `max`
 * characters without splitting a surrogate pair. The result is plain text: every output escapes it in its own way.
 */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const LINE_BREAK = /[\t\n\v\f\r\u0085\u2028\u2029]/g;
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/g;
// Bidirectional embeddings, overrides and isolates, the marks LRM, RLM and ALM, and the byte order mark.
const DIRECTION = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

export function untrustedText(value: string, max: number) {
  const clean = value.normalize("NFC").replace(LONE_SURROGATE, "").replace(LINE_BREAK, " ").replace(CONTROL, "")
    .replace(DIRECTION, "").replace(/\s+/g, " ").trim();
  return Array.from(clean).slice(0, max).join("").trim();
}
