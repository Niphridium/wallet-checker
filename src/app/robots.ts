import type { MetadataRoute } from "next";
import { SITE } from "@/lib/site/config";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      // отчёты по конкретным адресам индексировать не нужно: они одноразовые и создают нагрузку
      { userAgent: "*", allow: "/", disallow: ["/ru/report/", "/en/report/", "/report/", "/api/"] },
    ],
    sitemap: `${SITE.url}/sitemap.xml`,
  };
}
