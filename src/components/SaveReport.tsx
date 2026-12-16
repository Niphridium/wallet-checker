"use client";

import { useState } from "react";
import { WalletBlockAction } from "./WalletBlockAction";
import { href, type Lang } from "@/lib/i18n";
import { browserStorage } from "@/lib/storage/browser";
import { ownerFetch } from "@/lib/api/client";
import { Button } from "@/components/ui/Button";

type Props = { address: string; checkId: string; url: string; publicKey: string; lang: Lang };

export function SaveReport({ address, checkId, url, publicKey, lang }: Props) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const ru = lang === "ru";
  const [savedId, setSavedId] = useState<string>();

  async function save(action: "save" | "monitor") {
    setBusy(true);
    setMessage("");
    try {
      const { data } = await browserStorage(url, publicKey).auth.getSession();
      if (!data.session) {
        window.location.assign(href("/account", lang) + "?next=" + encodeURIComponent(href("/report/" + checkId, lang)));
        return;
      }
      const response = await ownerFetch("/api/account", data.session.access_token, { method: "POST", json: { action, checkId } });
      if (response.status === 404) {
        setMessage(ru ? "Срок хранения снимка истёк или он недоступен." : "The snapshot expired or is unavailable.");
        return;
      }
      if (!response.ok) throw new Error();
      if (action === "save") setSavedId((await response.json()).id);
      setMessage(action === "save"
        ? (ru ? "Отчёт сохранён в кабинете." : "Report saved to your account.")
        : (ru ? "Адрес добавлен в радар. Изменения появятся в разделе «Радар кошельков»." : "Address added to the radar. Changes will appear in Wallet radar."));
    } catch {
      setMessage(ru ? "Не удалось выполнить действие. Попробуй ещё раз." : "Could not complete the action. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => void save("save")}>
          {ru ? "Сохранить отчёт" : "Save report"}
        </Button>
        <Button size="sm" disabled={busy} onClick={() => void save("monitor")}>
          {ru ? "Добавить в радар" : "Add to radar"}
        </Button>
        <WalletBlockAction key={address} address={address} lang={lang} url={url} publicKey={publicKey} />
        <a className="px-3 py-3 text-sm text-ink-soft underline" href={href("/account", lang)}>{ru ? "Мои отчёты" : "My reports"}</a>
      </div>
      {message && <p className="mt-2 text-sm text-warn-text" role="status">{message}</p>}
      {savedId && (
        <a className="mt-2 inline-block text-sm text-brand underline" href={href("/risk-reports?report=" + savedId, lang)}>
          {ru ? "Открыть сохранённый отчёт" : "Open saved report"}
        </a>
      )}
    </div>
  );
}
