"use client";

import { useState } from "react";

/** Адрес группами по 4 символа: так его проще сверить целиком, а не по краям. */
export function AddressGroups({ address, copyLabel, copiedLabel, className = "" }: { address: string; copyLabel: string; copiedLabel: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const groups = address.match(/.{1,4}/g) ?? [address];

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* буфер недоступен — ничего не делаем */
    }
  }

  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${className}`}>
      <span className="flex flex-wrap gap-x-[0.45em] font-mono text-[15px] leading-relaxed sm:text-base" aria-label={address}>
        {groups.map((g, i) => (
          <span key={i} className={`whitespace-nowrap ${i % 2 ? "text-ink-soft" : ""}`}>
            {g}
          </span>
        ))}
      </span>
      <button
        type="button"
        onClick={copy}
        className="rounded-md border border-rule px-2.5 py-1 text-xs text-ink-soft transition-colors hover:border-brand hover:text-brand"
      >
        {copied ? copiedLabel : copyLabel}
      </button>
    </div>
  );
}
