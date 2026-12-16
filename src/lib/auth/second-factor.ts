/**
 * The two access levels after sign-in (00-security.md, C-05 and C-36). The server decides with `ownerRefusal`;
 * the browser uses the same limits to ask for the code before the server has to refuse.
 */
export const SESSION_CODE_SECONDS = 12 * 60 * 60;
export const FRESH_CODE_SECONDS = 15 * 60;
/** A code time further ahead of this server's clock is no code: a clock running ahead, or a time in milliseconds. */
export const CLOCK_AHEAD_SECONDS = 60;
/**
 * The two names Supabase Auth gives an app code in `amr` (auth-js AMRMethods lists both). Nothing else counts: not a
 * phone code, a passkey, a recovery code, a password or an e-mail link.
 */
const APP_CODE_METHODS = new Set(["totp", "mfa/totp"]);

/** `owner`: every route after sign-in. `fresh`: import and export to a file (the list is `src/app/routes.manifest.ts`). */
export type OwnerAccess = "owner" | "fresh";
export type Refusal = "sign_in" | "second_factor" | "fresh_second_factor" | "factor_changed";

/** Unix seconds of the last app code entered in this session, from the token's `amr` claim; null without one. */
export function lastCodeAt(amr: unknown, now: number): number | null {
  if (!Array.isArray(amr)) return null;
  let last: number | null = null;
  for (const entry of amr) {
    const time = APP_CODE_METHODS.has(entry?.method) ? entry.timestamp : undefined;
    if (Number.isSafeInteger(time) && time <= now + CLOCK_AHEAD_SECONDS && (last === null || time > last)) last = time;
  }
  return last;
}

export type Identity = {
  /** From Supabase Auth for this token: the current user record, not the token. */
  user: { id: string; app_metadata?: Record<string, unknown>; factors?: { id: string; status: string }[] };
  /** Claims of the same token; Supabase Auth has verified it. */
  claims: { sub?: unknown; aal?: unknown; amr?: unknown };
};

/** Why this identity may not act at this level; null when it may. `now` is in Unix seconds. */
export function ownerRefusal({ user, claims }: Identity, access: OwnerAccess, now: number): Refusal | null {
  if (claims.sub !== user.id || user.app_metadata?.role !== "owner") return "sign_in";
  const code = claims.aal === "aal2" ? lastCodeAt(claims.amr, now) : null;
  if (code === null || now - code > SESSION_CODE_SECONDS) return "second_factor";
  // Pinned by scripts/owner/pin-factors.mjs. The token does not name the factor that gave the code: a factor added with a
  // stolen session would give it fresh codes and renew its 12 hours. A factor outside the list, or a pinned one gone, stops all.
  const pinned = user.app_metadata?.factors;
  const verified = (user.factors ?? []).filter(factor => factor.status === "verified").map(factor => factor.id).sort();
  const expected = Array.isArray(pinned) && pinned.every(id => typeof id === "string") ? [...pinned].sort() : [];
  if (!verified.length || JSON.stringify(verified) !== JSON.stringify(expected)) return "factor_changed";
  return access === "fresh" && now - code > FRESH_CODE_SECONDS ? "fresh_second_factor" : null;
}

/**
 * What the workspace shows for a signed-in session, from supabase-js `mfa.getAuthenticatorAssuranceLevel()`:
 * the first authenticator, the code step, or the page.
 */
export function sessionStep(level: { currentLevel: string | null; nextLevel: string | null; currentAuthenticationMethods: unknown }, now: number) {
  if (level.nextLevel !== "aal2") return "enrol" as const;
  const code = level.currentLevel === "aal2" ? lastCodeAt(level.currentAuthenticationMethods, now) : null;
  return code === null || now - code > SESSION_CODE_SECONDS ? "code" as const : "page" as const;
}
