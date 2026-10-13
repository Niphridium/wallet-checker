import type { MetadataRoute } from "next";
import { LANGS } from "@/lib/i18n";
import { SITE } from "@/lib/site/config";
import { GUIDE_SLUGS } from "@/lib/guides";

const PAGES = ["", "/project", "/about", "/guide", ...GUIDE_SLUGS.map((s) => `/guide/${s}`), "/terms", "/privacy"];

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return PAGES.flatMap((p) =>
    LANGS.map((lang) => ({
      url: `${SITE.url}/${lang}${p}`,
      lastModified: now,
      changeFrequency: p === "" ? ("weekly" as const) : ("monthly" as const),
      priority: p === "" ? 1 : 0.6,
      alternates: { languages: Object.fromEntries(LANGS.map((l) => [l, `${SITE.url}/${l}${p}`])) },
    })),
  );
}
