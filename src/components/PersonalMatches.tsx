"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { Lang } from "@/lib/i18n";
import type { PersonalMatch } from "@/lib/lists/server";
import { browserStorage } from "@/lib/storage/browser";
import { ownerFetch } from "@/lib/api/client";

type Props = { checkId: string; url: string; publicKey: string; lang: Lang; children?: ReactNode };

/**
 * One request per check, session and list change for every block of the page that shows the owner's matches (the advice,
 * the «Рабочее место» strip, the phone sheet). A list change («wallet-lists-changed») starts a new round.
 */
const requests = new Map<string, Promise<PersonalMatch[]>>();
let round = 0;
let listening = false;

function requestMatches(checkId: string, token: string) {
  const key = `${round}:${checkId}:${token}`;
  let pending = requests.get(key);
  if (!pending) {
    pending = ownerFetch("/api/personal-matches", token, { method: "POST", json: { checkId } }).then(async (response) => {
      if (!response.ok) throw new Error();
      return (await response.json()).matches as PersonalMatch[];
    });
    requests.set(key, pending);
    pending.catch(() => requests.delete(key));
  }
  return pending;
}

/** The signed-in owner's matches for a stored check: null while loading, `anonymous` without a session. */
export function usePersonalMatches(checkId: string, url: string, publicKey: string) {
  const [matches, setMatches] = useState<PersonalMatch[] | null>(null);
  const [error, setError] = useState(false);
  const [anonymous, setAnonymous] = useState(false);

  useEffect(() => {
    if (!listening) {
      listening = true;
      window.addEventListener("wallet-lists-changed", () => { round++; });
    }
    let live = true;
    let version = 0;
    const db = browserStorage(url, publicKey);
    const load = async () => {
      const current = ++version;
      setMatches(null);
      setError(false);
      const { data } = await db.auth.getSession();
      if (!live || version !== current) return;
      if (!data.session) {
        setAnonymous(true);
        return;
      }
      setAnonymous(false);
      try {
        const found = await requestMatches(checkId, data.session.access_token);
        if (live && version === current) setMatches(found);
      } catch {
        if (live && version === current) setError(true);
      }
    };
    void load();
    window.addEventListener("wallet-lists-changed", load);
    const { data } = db.auth.onAuthStateChange(() => void load());
    return () => {
      live = false;
      window.removeEventListener("wallet-lists-changed", load);
      data.subscription.unsubscribe();
    };
  }, [checkId, url, publicKey]);

  return { matches, error, anonymous };
}

/**
 * `children` is the public advice. It stays hidden while the lists load, after an error and for an address in the owner's
 * blacklist. The matches themselves are in the «Рабочее место» strip (ReportOwnerActions).
 */
export function PersonalMatches({ checkId, url, publicKey, lang, children }: Props) {
  const { matches, error, anonymous } = usePersonalMatches(checkId, url, publicKey);
  const ru = lang === "ru";
  if (matches?.some(m => m.category === "blacklist" && m.scope === "address")) return (
    <p role="alert" className="rounded-md bg-warn-tint p-4 font-semibold">
      {ru
        ? "Адрес в вашем личном чёрном списке. Проверьте причину, прежде чем продолжать. Общий балл учитывает только публичные проверки."
        : "This address is in your personal blacklist. Review the reason before proceeding. The public score reflects public checks only."}
    </p>
  );
  if (error) return (
    <p role="status" className="text-warn-text">
      {ru ? "Личные списки не проверены. Повторите проверку, прежде чем решать." : "Personal lists were not checked. Recheck before deciding."}
    </p>
  );
  if (matches === null && !anonymous) return (
    <p role="status" className="text-ink-soft">
      {ru ? "Проверяем личные списки, затем покажем совет…" : "Checking personal lists before showing advice…"}
    </p>
  );
  return <>{children}</>;
}
