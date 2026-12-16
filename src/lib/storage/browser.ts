"use client";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
let client: SupabaseClient | undefined;
/**
 * PKCE: the client accepts a session from the address only as a code that this browser asked for itself,
 * so a link with somebody else's tokens after # cannot replace the signed-in session. Password sign-in is unchanged.
 */
export function browserStorage(url: string, key: string) {
  return client ??= createClient(url, key, { auth: { flowType: "pkce" } });
}
