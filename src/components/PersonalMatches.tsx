"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { Lang } from "@/lib/i18n";
import type { PersonalMatch } from "@/lib/lists/server";
import { browserStorage } from "@/lib/storage/browser";
import { ownerFetch } from "@/lib/api/client";

type Props = { checkId: string; url: string; publicKey: string; lang: Lang; children?: ReactNode };

/** `children` is the public advice. It stays hidden while the lists load, after an error and for a blacklisted address. */
export function PersonalMatches({ checkId, url, publicKey, lang, children }: Props) {
  const [matches, setMatches] = useState<PersonalMatch[] | null>(null);
  const [error, setError] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const ru = lang === "ru";

  useEffect(() => {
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
        const response = await ownerFetch("/api/personal-matches", data.session.access_token, { method: "POST", json: { checkId } });
        if (!response.ok) throw new Error();
        const json = await response.json();
        if (live && version === current) setMatches(json.matches);
      } catch {
        if (live && version === current) setError(true);
      }
    };
    void load();
    window.addEventListener("wallet-lists-changed", load);
    const { data } = db.auth.onAuthStateChange(() => {
      setMatches(null);
      void load();
    });
    return () => {
      live = false;
      window.removeEventListener("wallet-lists-changed", load);
      data.subscription.unsubscribe();
    };
  }, [checkId, url, publicKey]);

  const blocked = matches?.some(m => m.category === "blacklist" && m.scope === "address");
  const advice = blocked ? (
    <p role="alert" className="rounded-md bg-warn-tint p-4 font-semibold">
      {ru
        ? "Адрес в вашем личном чёрном списке. Проверьте причину, прежде чем продолжать. Общий балл учитывает только публичные проверки."
        : "This address is in your personal blacklist. Review the reason before proceeding. The public score reflects public checks only."}
    </p>
  ) : error ? (
    <p role="status" className="text-warn-text">
      {ru ? "Личные списки не проверены. Повторите проверку, прежде чем решать." : "Personal lists were not checked. Recheck before deciding."}
    </p>
  ) : matches === null && !anonymous ? (
    <p role="status" className="text-ink-soft">
      {ru ? "Проверяем личные списки, затем покажем совет…" : "Checking personal lists before showing advice…"}
    </p>
  ) : children;
  // Loading or failed: one line in place of the advice. The error is not repeated in a matches block below.
  if (matches === null) return <>{advice}</>;

  // Inside the «Что делать» panel: a line above, no nested panel.
  return (
    <>
      {advice}
      <div className="mt-5 border-t border-rule pt-4">
        <h3 className="type-h3">{ru ? "Совпадения с вашими списками" : "Matches in your lists"}</h3>
        <p className="mt-1 text-sm text-ink-soft">
          {ru
            ? "Личные метки — не официальные санкции. Чтобы получить PDF с этими метками, сохраните отчёт и скачайте его в рабочем месте."
            : "Personal labels are not official sanctions. For a PDF with these labels, save the report and download it from your workspace."}
        </p>
        {!matches.length ? (
          <p className="mt-3 text-sm">
            {ru ? "Совпадений нет ни у проверенного адреса, ни у показанных контрагентов." : "No matches in the checked address or displayed counterparties."}
          </p>
        ) : (
          <ul className="mt-3 space-y-4 text-sm">
            {matches.map(m => (
              <li key={m.listId ? m.listId + m.address : m.address}>
                <p className="break-words font-semibold">
                  {m.label} · {m.category === "blacklist" ? (ru ? "Личный чёрный список" : "Personal blacklist")
                    : m.category === "custom" ? (ru ? "Пользовательский список" : "Custom list")
                    : (ru ? "Доверенный адрес" : "Trusted address")}
                </p>
                <p className="text-ink-soft">
                  {m.scope === "address" ? (ru ? "Проверяемый адрес" : "Checked address") : (ru ? "Контрагент" : "Counterparty")}
                </p>
                <p translate="no" className="type-mono break-all">{m.address}</p>
                {m.reason && <p className="mt-1 break-words">{m.reason}</p>}
                {m.source && <p className="break-words text-ink-soft">{ru ? "Источник" : "Source"}: {m.source}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
