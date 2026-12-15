"use client";

import { useEffect, useState } from "react";
import { sameRiskParameters, type SavedRiskProfile } from "@/lib/cases/risk-preview";
import type { RiskReport } from "@/lib/risk/types";
import { ownProfile, type ProfileAccount } from "@/lib/risk/personal-profile";
import type { Lang } from "@/lib/i18n";
import { CaseRiskPreview } from "./CaseRiskPreview";

export function SnapshotRiskProfile({ account, token, report, lang, settings = false }: {
  account: ProfileAccount; token: string; report?: RiskReport; lang: Lang; settings?: boolean;
}) {
  const ru = lang === "ru";
  const [open, setOpen] = useState(settings);
  const [saved, setSaved] = useState<SavedRiskProfile>();
  const [status, setStatus] = useState<"loading" | "ready" | "saving" | "saved" | "error">("loading");
  const [reload, setReload] = useState(0);
  const { url, publicKey, owner } = account;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    ownProfile({ url, publicKey, owner }, token, controller.signal).then(value => {
      if (!controller.signal.aborted) { setSaved(value); setStatus("ready"); }
    }).catch(() => { if (!controller.signal.aborted) setStatus("error"); });
    return () => controller.abort();
  }, [open, token, url, publicKey, owner, reload]);

  async function apply(profile: SavedRiskProfile) {
    setStatus("saving");
    try {
      const stored = await ownProfile(account, token, undefined, profile);
      if (!stored || !sameRiskParameters(profile.parameters, stored.parameters)) throw new Error("profile_missing");
      setSaved(stored);
      setStatus("saved");
    } catch { setStatus("error"); }
  }

  return <section className="rounded-xl border border-rule p-4">
    {!settings && <button type="button" className="font-semibold text-brand" aria-expanded={open}
      disabled={status === "saving"} onClick={() => { setStatus("loading"); setOpen(!open); }}>
      {ru ? "Личный профиль риска" : "Personal risk profile"}
    </button>}
    {open && <div className="mt-3 space-y-2">
      <p className="text-sm text-ink-soft">{ru ? "Сохранённые настройки применяются в предпросмотре отчётов TRON и BTC этого аккаунта."
        : "Saved settings apply to previews of TRON and BTC reports in this account."}</p>
      {status === "error" && <p role="alert" className="text-sm text-warn">
        {ru ? "Не удалось подтвердить настройки аккаунта." : "Could not confirm your account settings."}{" "}
        <button className="underline" onClick={() => { setStatus("loading"); setReload(value => value + 1); }}>{ru ? "Загрузить заново" : "Reload settings"}</button>
      </p>}
      <p role="status" className="text-sm">{status === "loading" ? (ru ? "Загружаем настройки…" : "Loading settings…")
        : status === "saving" ? (ru ? "Сохраняем…" : "Saving…")
        : status === "saved" ? (ru ? "Профиль сохранён в аккаунте." : "Profile saved to your account.") : null}</p>
      {status !== "loading" && <CaseRiskPreview key={JSON.stringify(saved) ?? "default"} snapshot={report}
        lang={lang} baseline={saved} disabled={status === "saving" || status === "error"} onApply={apply} />}
    </div>}
  </section>;
}
