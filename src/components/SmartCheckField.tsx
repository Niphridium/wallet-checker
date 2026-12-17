"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { validateAddress } from "@/lib/chains/address";
import { href, type Lang } from "@/lib/i18n";
import { addressErrorText } from "@/lib/i18n/report";

/**
 * Temporary stand-in for G2's smart check field (same export): today's wallet check, compact. An address opens its report.
 * The coordinator replaces this file with G2's at merge.
 */
export function SmartCheckField({ lang, variant = "page" }: { lang: Lang; variant?: "page" | "header" }) {
  const ru = lang === "ru";
  const router = useRouter();
  const id = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function check() {
    setError("");
    const wallet = await validateAddress(text.trim());
    if (!wallet.ok) { setError(addressErrorText(wallet, lang)); return; }
    setBusy(true);
    router.push(href(`/report/${encodeURIComponent(wallet.address)}`, lang));
  }

  return <form noValidate className="min-w-0" onSubmit={event => { event.preventDefault(); void check(); }}>
    <label htmlFor={id} className="sr-only">{ru ? "Адрес или хеш транзакции" : "Address or transaction hash"}</label>
    <div className={`relative flex min-w-0 gap-2 ${variant === "header" ? "" : "flex-col sm:flex-row"}`}>
      <Input id={id} mono value={text} placeholder={ru ? "Адрес или хеш транзакции" : "Address or transaction hash"}
        aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}
        autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} enterKeyHint="go"
        onChange={event => { setText(event.target.value); if (error) setError(""); }}
        className={`w-full min-w-0 ${variant === "header" ? "max-sm:min-h-14 max-sm:pr-32 sm:w-105" : ""}`} />
      <Button type="submit" variant="primary" loading={busy} loadingLabel={ru ? "Проверяем…" : "Checking…"}
        className={variant === "header" ? "shrink-0 max-sm:absolute max-sm:top-1.5 max-sm:right-1.5 max-sm:min-h-11 max-sm:px-4.5" : ""}>
        {ru ? "Проверить" : "Check"}
      </Button>
    </div>
    {error && <p id={`${id}-error`} role="alert" className="mt-2 flex items-start gap-2 text-sm text-danger-text">
      <span className="flex h-5 shrink-0 items-center"><CircleAlert aria-hidden className="size-4" /></span>{error}
    </p>}
  </form>;
}
