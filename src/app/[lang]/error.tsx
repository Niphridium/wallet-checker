"use client";

import { useEffect } from "react";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { Button, ButtonLink } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { getDict, href } from "@/lib/i18n";
import { useLang } from "@/lib/i18n/client";

/** Сбой страницы: публичная шапка, что случилось, «На главную» и «Повторить». */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const lang = useLang();
  const t = getDict(lang).error;
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <>
      <SiteHeader lang={lang} />
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-7 sm:py-14">
        <PageHeader
          title={t.title}
          purpose={t.text}
          action={<ButtonLink href={href("/", lang)} variant="primary">{t.home}</ButtonLink>}
          secondary={<Button onClick={reset}>{t.retry}</Button>}
        />
        {error.digest && <p className="text-sm text-ink-mute">{t.code} <span translate="no" className="font-mono">{error.digest}</span></p>}
      </main>
      <SiteFooter lang={lang} />
    </>
  );
}
