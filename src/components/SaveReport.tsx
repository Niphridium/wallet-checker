"use client";

import { useState } from "react";
import { ownerFetch } from "@/lib/api/client";
import { getDict, href, type Lang } from "@/lib/i18n";
import { browserStorage } from "@/lib/storage/browser";

type SaveAction = "save" | "monitor";

/**
 * The owner's «Сохранить» and «Добавить в радар» for a stored check (POST /api/account). Without a session it opens the
 * account page and comes back to the report.
 */
export function useSaveReport(checkId: string, url: string, publicKey: string, lang: Lang) {
  const o = getDict(lang).report.owner;
  const [pending, setPending] = useState<SaveAction>();
  const [message, setMessage] = useState("");
  const [savedId, setSavedId] = useState<string>();

  async function run(action: SaveAction) {
    setPending(action);
    setMessage("");
    try {
      const { data } = await browserStorage(url, publicKey).auth.getSession();
      if (!data.session) {
        window.location.assign(href("/account", lang) + "?next=" + encodeURIComponent(href("/report/" + checkId, lang)));
        return;
      }
      const response = await ownerFetch("/api/account", data.session.access_token, { method: "POST", json: { action, checkId } });
      if (response.status === 404) {
        setMessage(o.expired);
        return;
      }
      if (!response.ok) throw new Error();
      if (action === "save") setSavedId((await response.json()).id);
      setMessage(action === "save" ? o.saved : o.monitored);
    } catch {
      setMessage(o.failed);
    } finally {
      setPending(undefined);
    }
  }

  return { run, pending, message, savedId };
}

/** The outcome of «Сохранить» or «Добавить в радар», read out when it appears; after a save, the link to the saved report. */
export function SaveStatus({ state, lang }: { state: ReturnType<typeof useSaveReport>; lang: Lang }) {
  const o = getDict(lang).report.owner;
  return (
    <p role="status" className="text-sm text-ink-soft">
      {state.message}
      {state.savedId && <> <a className="link font-semibold" href={href("/risk-reports?report=" + state.savedId, lang)}>{o.openSaved}</a></>}
    </p>
  );
}
