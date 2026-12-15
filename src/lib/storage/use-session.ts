"use client";

import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { browserStorage } from "./browser";

export function useBrowserSession(url?: string, publicKey?: string) {
  const [session, setSession] = useState<Session | null>();
  useEffect(() => {
    if (!url || !publicKey) return;
    const { data } = browserStorage(url, publicKey).auth.onAuthStateChange((_event, current) => setSession(current));
    return () => data.subscription.unsubscribe();
  }, [url, publicKey]);
  return url && publicKey ? session : null;
}
