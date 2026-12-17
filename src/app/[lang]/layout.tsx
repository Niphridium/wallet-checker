import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Manrope } from "next/font/google";
import { DEFAULT_LANG, getDict, href, isLang, LANGS, type Lang } from "@/lib/i18n";
import { SITE } from "@/lib/site/config";
import { MotionRoot } from "@/components/ui/Motion";
import "../globals.css";
import "../graph.css";
import "../motion.css";

/** Manrope — переменный шрифт интерфейса (он же --font-display в globals.css); JetBrains Mono — адреса, суммы, надзаголовки. */
const sans = Manrope({ variable: "--font-sans", subsets: ["latin", "cyrillic"] });
const mono = JetBrains_Mono({ variable: "--font-mono", subsets: ["latin", "cyrillic"], weight: ["400", "500"] });

export const viewport: Viewport = { colorScheme: "light" };

export function generateStaticParams() {
  return LANGS.map((lang) => ({ lang }));
}

/** В layout не бросаем 404 (иначе некуда отрисовать not-found): неизвестный язык → язык по умолчанию. */
async function safeLang(params: Promise<{ lang: string }>): Promise<Lang> {
  const { lang } = await params;
  return isLang(lang) ? lang : DEFAULT_LANG;
}

export async function generateMetadata({ params }: LayoutProps<"/[lang]">): Promise<Metadata> {
  const lang = await safeLang(params);
  const d = getDict(lang);
  return {
    metadataBase: new URL(SITE.url),
    title: { default: `${d.site.name} — ${d.site.tagline}`, template: `%s — ${d.site.name}` },
    description: d.site.description,
    alternates: { canonical: href("/", lang), languages: { ru: "/ru", en: "/en", "x-default": "/en" } },
    openGraph: {
      type: "website",
      siteName: d.site.name,
      locale: lang === "ru" ? "ru_RU" : "en_US",
      alternateLocale: lang === "ru" ? "en_US" : "ru_RU",
      title: `${d.site.name} — ${d.site.tagline}`,
      description: d.site.description,
    },
    twitter: { card: "summary_large_image" },
    robots: { index: true, follow: true },
  };
}

export default async function LangLayout({ children, params }: LayoutProps<"/[lang]">) {
  const lang = await safeLang(params);
  return (
    <html lang={getDict(lang).htmlLang} className={`${sans.variable} ${mono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-paper text-ink">
        {children}
        <MotionRoot />
      </body>
    </html>
  );
}
