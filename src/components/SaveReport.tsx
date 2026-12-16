"use client";

import { useState } from "react";
import { Button, buttonClass } from "@/components/ui/Button";
import { ownerFetch } from "@/lib/api/client";
import { getDict, href, type Lang } from "@/lib/i18n";
import { browserStorage } from "@/lib/storage/browser";

/** Пункт меню «Ещё»: тихая кнопка или ссылка во всю ширину. */
export const menuItemClass = `${buttonClass("quiet")} w-full justify-start text-left`;

type Props = { checkId: string; url: string; publicKey: string; lang: Lang };

/** «Сохранить отчёт» и «Добавить в радар» — пункты меню «Ещё». Итог — строкой в aria-live под ними. */
export function SaveReport({ checkId, url, publicKey, lang }: Props) {
  const o = getDict(lang).report.owner;
  const [pending, setPending] = useState<"save" | "monitor">();
  const [message, setMessage] = useState("");
  const [savedId, setSavedId] = useState<string>();

  async function run(action: "save" | "monitor") {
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

  return (
    <>
      <Button variant="quiet" fullWidth className="justify-start text-left" disabled={!!pending} loading={pending === "save"} loadingLabel={o.saving}
        onClick={() => void run("save")}>
        {o.save}
      </Button>
      <Button variant="quiet" fullWidth className="justify-start text-left" disabled={!!pending} loading={pending === "monitor"} loadingLabel={o.monitoring}
        onClick={() => void run("monitor")}>
        {o.monitor}
      </Button>
      {savedId && <a className={menuItemClass} href={href("/risk-reports?report=" + savedId, lang)}>{o.openSaved}</a>}
      <p role="status" className="px-5 text-sm text-ink-soft">{message}</p>
    </>
  );
}
