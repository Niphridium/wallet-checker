import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @react-pdf рендерит на сервере Node.js — не бандлим его
  serverExternalPackages: ["@react-pdf/renderer"],
  // шрифты PDF читаются с диска во время запроса — включаем их в серверную сборку
  outputFileTracingIncludes: {
    "/*": ["./data/services-bitcoin-index.json", "./data/ofac-bitcoin.json"],
    "/[lang]/report/**": ["./assets/fonts/**"],
    "/api/saved-reports/**": ["./assets/fonts/**"],
    "/[lang]/opengraph-image": ["./assets/fonts/**"],
  },
  // «Тарифы» больше нет — старые ссылки ведут на «О проекте»
  async redirects() {
    return [{ source: "/:lang(ru|en)/pricing", destination: "/:lang/project", permanent: true }];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
