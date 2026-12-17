"use client";

import { Check, Copy } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import type { Lang } from "@/lib/i18n";
import { shortAddr } from "@/shared/short-addr";

const KIND = { address: { ru: "адрес", en: "address" }, hash: { ru: "хеш", en: "hash" }, id: { ru: "номер", en: "ID" } } as const;

type AddressTextProps = {
  value: string;
  kind?: keyof typeof KIND;
  /** short: первые 5 … последние 5 знаков, полный текст — в title и для экранного диктора. */
  display?: "full" | "short";
  /** Для full: группы по 4 знака, чтобы сверять целиком. */
  groups?: boolean;
  /** true: «Копировать» beside the text; "icon": a square button with the copy icon, the text keeps its line and wraps. */
  copy?: boolean | "icon";
  href?: string;
  lang: Lang;
};

export function AddressText({ value, kind = "address", display = "full", groups, copy, href, lang }: AddressTextProps) {
  const [copied, setCopied] = useState(false);
  const ru = lang === "ru";
  const short = display === "short";

  async function copyValue() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* буфер недоступен — ничего не делаем */
    }
  }

  const text = short ? shortAddr(value)
    : groups ? (
      <span className="inline-flex flex-wrap gap-x-2">
        {(value.match(/.{1,4}/g) ?? [value]).map((group, i) => (
          <span key={i} className={i % 2 ? "text-ink-soft" : undefined}>{group}</span>
        ))}
      </span>
    ) : value;
  const shown = href ? (
    <Link href={href} title={short ? value : undefined} aria-label={short ? value : undefined} translate="no" className="type-mono link break-all">{text}</Link>
  ) : short ? (
    <span title={value} translate="no" className="type-mono"><span aria-hidden>{text}</span><span className="sr-only">{value}</span></span>
  ) : (
    <span translate="no" className="type-mono break-all">{text}</span>
  );

  const done = ru ? "Скопировано" : "Copied";
  return (
    <span className={`inline-flex min-w-0 items-center gap-x-3 gap-y-2${copy === "icon" ? "" : " flex-wrap"}`}>
      {shown}
      {copy === "icon" ? (
        <>
          <Button size="icon" onClick={() => void copyValue()} aria-label={`${ru ? "Копировать" : "Copy"} ${KIND[kind][lang]}`}>
            {copied ? <Check aria-hidden className="size-5" /> : <Copy aria-hidden className="size-5" />}
          </Button>
          <span role="status" className="sr-only">{copied ? done : ""}</span>
        </>
      ) : copy && (
        <Button size="sm" onClick={() => void copyValue()} aria-label={`${ru ? "Копировать" : "Copy"} ${KIND[kind][lang]}`}>
          <span aria-live="polite">{copied ? done : ru ? "Копировать" : "Copy"}</span>
        </Button>
      )}
    </span>
  );
}
