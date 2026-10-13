"use client";

import Link from "next/link";
import { useEffect } from "react";
import { getDict, href } from "@/lib/i18n";
import { useLang } from "@/lib/i18n/client";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const lang = useLang();
  const t = getDict(lang).error;
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-start justify-center px-4 py-20 sm:px-6">
      <p className="text-sm text-ink-soft">{t.kicker}</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">{t.title}</h1>
      <p className="mt-3 max-w-[48ch] text-ink-soft">
        {t.text}
        {error.digest && (
          <span className="mt-1 block text-xs">
            {t.code} {error.digest}
          </span>
        )}
      </p>
      <div className="mt-6 flex gap-2">
        <button type="button" onClick={reset} className="inline-flex h-11 items-center rounded-lg bg-brand px-5 text-sm font-semibold text-brand-ink">
          {t.retry}
        </button>
        <Link href={href("/", lang)} className="inline-flex h-11 items-center rounded-lg border border-rule px-5 text-sm font-medium">
          {t.home}
        </Link>
      </div>
    </main>
  );
}
