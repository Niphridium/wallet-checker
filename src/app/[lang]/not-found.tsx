"use client";

import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { getDict, href } from "@/lib/i18n";
import { useLang } from "@/lib/i18n/client";

/** Нет такой страницы: публичная шапка, что случилось и одна кнопка «На главную». */
export default function NotFound() {
  const lang = useLang();
  const t = getDict(lang).notFound;
  return (
    <>
      <SiteHeader lang={lang} />
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-7 sm:py-14">
        <PageHeader title={t.title} purpose={t.text} action={<ButtonLink href={href("/", lang)} variant="primary">{t.cta}</ButtonLink>} />
      </main>
      <SiteFooter lang={lang} />
    </>
  );
}
